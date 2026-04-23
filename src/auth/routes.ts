import { Router } from 'express';
import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { resolveMx } from 'node:dns/promises';
import { z } from 'zod';
import { mutateStore, withStore } from '../store.js';
import type { StoredUser, User } from '../types.js';
import { sendPasswordResetEmail } from './email.js';

const JWT_HEADER_SEGMENT = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
const JWT_SECRET = process.env.JWT_SECRET?.trim() || 'replace-this-dev-secret-before-production';
const JWT_EXPIRES_IN_SECONDS = Number(process.env.JWT_EXPIRES_IN_SECONDS ?? 60 * 60 * 24 * 7);
const EMAIL_MX_LOOKUP_ENABLED = process.env.EMAIL_MX_LOOKUP_ENABLED !== 'false';
const EMAIL_MX_LOOKUP_TIMEOUT_MS = Number(process.env.EMAIL_MX_LOOKUP_TIMEOUT_MS ?? 3000);
const PASSWORD_RESET_TTL_MS = Number(process.env.PASSWORD_RESET_TTL_MS ?? 1000 * 60 * 30);
const PASSWORD_RESET_URL_BASE = (process.env.PASSWORD_RESET_URL_BASE?.trim() || 'http://localhost:5173/reset-password')
  .replace(/\/+$/, '');

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  '10minutemail.com',
  'dispostable.com',
  'guerrillamail.com',
  'maildrop.cc',
  'mailinator.com',
  'sharklasers.com',
  'tempmail.com',
  'trashmail.com',
  'yopmail.com',
]);

const toPublicUser = (user: StoredUser): User => {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    companyName: user.companyName,
    plan: user.plan,
    createdAt: user.createdAt,
  };
};

const hashPassword = (password: string) => {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
};

const verifyPassword = (password: string, storedPasswordHash: string) => {
  const [salt, storedHash] = storedPasswordHash.split(':');
  if (!salt || !storedHash) {
    return false;
  }

  const computedHash = scryptSync(password, salt, 64).toString('hex');
  const storedHashBuffer = Buffer.from(storedHash, 'hex');
  const computedHashBuffer = Buffer.from(computedHash, 'hex');

  if (storedHashBuffer.length !== computedHashBuffer.length) {
    return false;
  }

  return timingSafeEqual(storedHashBuffer, computedHashBuffer);
};

const hashResetToken = (token: string) => {
  return createHash('sha256').update(token).digest('hex');
};

const createPasswordResetToken = () => {
  const rawToken = randomBytes(32).toString('hex');
  return {
    rawToken,
    tokenHash: hashResetToken(rawToken),
    expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS).toISOString(),
  };
};

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('Email verification timed out.'));
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timeout);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timeout);
        reject(error);
      });
  });
};

const extractEmailDomain = (email: string) => {
  const atIndex = email.lastIndexOf('@');
  if (atIndex < 0) {
    return null;
  }

  return email.slice(atIndex + 1).toLowerCase();
};

const isDisposableDomain = (domain: string) => {
  return [...DISPOSABLE_EMAIL_DOMAINS].some((blockedDomain) => {
    return domain === blockedDomain || domain.endsWith(`.${blockedDomain}`);
  });
};

const verifyEmailAddress = async (email: string) => {
  const domain = extractEmailDomain(email);

  if (!domain) {
    return {
      isValid: false,
      message: 'Invalid email address.',
    };
  }

  if (isDisposableDomain(domain)) {
    return {
      isValid: false,
      message: 'Disposable email domains are not allowed.',
    };
  }

  if (!EMAIL_MX_LOOKUP_ENABLED) {
    return {
      isValid: true,
      message: null,
    };
  }

  try {
    const records = await withTimeout(resolveMx(domain), EMAIL_MX_LOOKUP_TIMEOUT_MS);

    if (!records.length) {
      return {
        isValid: false,
        message: 'Email domain cannot receive mail.',
      };
    }

    return {
      isValid: true,
      message: null,
    };
  } catch {
    return {
      isValid: false,
      message: 'Email domain could not be verified.',
    };
  }
};

const signJwt = (payload: Record<string, unknown>) => {
  const payloadSegment = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const data = `${JWT_HEADER_SEGMENT}.${payloadSegment}`;
  const signature = createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  return `${data}.${signature}`;
};

const issueUserToken = (userId: string) => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  return signJwt({
    sub: userId,
    iat: nowSeconds,
    exp: nowSeconds + JWT_EXPIRES_IN_SECONDS,
  });
};

const verifyJwt = (token: string): { sub: string } | null => {
  const [headerSegment, payloadSegment, signatureSegment] = token.split('.');

  if (!headerSegment || !payloadSegment || !signatureSegment) {
    return null;
  }

  const data = `${headerSegment}.${payloadSegment}`;
  const expectedSignature = createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  const providedSignatureBuffer = Buffer.from(signatureSegment);
  const expectedSignatureBuffer = Buffer.from(expectedSignature);

  if (providedSignatureBuffer.length !== expectedSignatureBuffer.length) {
    return null;
  }

  const isSignatureValid = timingSafeEqual(providedSignatureBuffer, expectedSignatureBuffer);

  if (!isSignatureValid) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf-8')) as {
      sub?: string;
      exp?: number;
    };

    if (!payload.sub || typeof payload.sub !== 'string' || typeof payload.exp !== 'number') {
      return null;
    }

    if (payload.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }

    return { sub: payload.sub };
  } catch {
    return null;
  }
};

const parseBearerToken = (authorizationHeader: string | undefined) => {
  if (!authorizationHeader) {
    return null;
  }

  const [scheme, token] = authorizationHeader.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    return null;
  }

  return token;
};

const getAuthenticatedUser = async (authorizationHeader: string | undefined) => {
  const token = parseBearerToken(authorizationHeader);
  if (!token) {
    return null;
  }

  const payload = verifyJwt(token);
  if (!payload) {
    return null;
  }

  return withStore((store) => store.users.find((user) => user.id === payload.sub) ?? null);
};

const passwordSchema = z.string()
  .min(8, 'Password must be at least 8 characters long.')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter.')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter.')
  .regex(/[0-9]/, 'Password must contain at least one number.')
  .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character.');

const signupSchema = z.object({
  email: z.string().trim().email(),
  password: passwordSchema,
  name: z.string().trim().min(1),
  companyName: z.string().trim().min(1),
  plan: z.enum(['starter', 'professional', 'enterprise']).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const updateProfileSchema = z.object({
  email: z.string().trim().email().optional(),
  name: z.string().trim().min(1).optional(),
  companyName: z.string().trim().min(1).optional(),
  plan: z.enum(['starter', 'professional', 'enterprise']).optional(),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email(),
});

const resetPasswordSchema = z.object({
  password: passwordSchema,
});

const resetTokenSchema = z.string().trim().min(20).max(256);

export const authRouter = Router();

authRouter.post('/signup', async (req, res, next) => {
  try {
    const input = signupSchema.parse(req.body);
    const normalizedEmail = input.email.toLowerCase();

    const emailVerification = await verifyEmailAddress(normalizedEmail);
    if (!emailVerification.isValid) {
      res.status(400).json({
        message: emailVerification.message,
        code: 'INVALID_EMAIL_ADDRESS',
      });
      return;
    }

    const createdUser = await mutateStore((store) => {
      const isEmailTaken = store.users.some((user) => user.email.toLowerCase() === normalizedEmail);
      if (isEmailTaken) {
        throw new Error('Email already in use.');
      }

      const user: StoredUser = {
        id: randomUUID(),
        email: normalizedEmail,
        name: input.name,
        companyName: input.companyName,
        plan: input.plan ?? 'starter',
        createdAt: new Date().toISOString(),
        passwordHash: hashPassword(input.password),
        emailVerified: true,
      };

      store.users.push(user);
      return user;
    });

    res.status(201).json({
      token: issueUserToken(createdUser.id),
      user: toPublicUser(createdUser),
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'Email already in use.') {
      res.status(409).json({ message: error.message, code: 'EMAIL_ALREADY_EXISTS' });
      return;
    }

    next(error);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const normalizedEmail = input.email.toLowerCase();

    const user = await withStore((store) => {
      return store.users.find((storedUser) => storedUser.email.toLowerCase() === normalizedEmail) ?? null;
    });

    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      res.status(401).json({ message: 'Invalid email or password.', code: 'INVALID_CREDENTIALS' });
      return;
    }

    res.json({
      token: issueUserToken(user.id),
      user: toPublicUser(user),
    });
  } catch (error) {
    next(error);
  }
});

authRouter.get('/me', async (req, res, next) => {
  try {
    const user = await getAuthenticatedUser(req.header('authorization'));
    if (!user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    res.json(toPublicUser(user));
  } catch (error) {
    next(error);
  }
});

authRouter.patch('/profile', async (req, res, next) => {
  try {
    const currentUser = await getAuthenticatedUser(req.header('authorization'));
    if (!currentUser) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const data = updateProfileSchema.parse(req.body);
    const normalizedEmail = data.email?.toLowerCase();

    if (normalizedEmail) {
      const emailVerification = await verifyEmailAddress(normalizedEmail);
      if (!emailVerification.isValid) {
        res.status(400).json({
          message: emailVerification.message,
          code: 'INVALID_EMAIL_ADDRESS',
        });
        return;
      }
    }

    const updatedUser = await mutateStore((store) => {
      const user = store.users.find((entry) => entry.id === currentUser.id);
      if (!user) {
        throw new Error('Unauthorized');
      }

      if (normalizedEmail) {
        const emailInUse = store.users.some((entry) => {
          return entry.id !== user.id && entry.email.toLowerCase() === normalizedEmail;
        });

        if (emailInUse) {
          throw new Error('Email already in use.');
        }

        user.email = normalizedEmail;
        user.emailVerified = true;
      }

      if (data.name) {
        user.name = data.name;
      }

      if (data.companyName) {
        user.companyName = data.companyName;
      }

      if (data.plan) {
        user.plan = data.plan;
      }

      return user;
    });

    res.json(toPublicUser(updatedUser));
  } catch (error) {
    if (error instanceof Error && error.message === 'Email already in use.') {
      res.status(409).json({ message: error.message, code: 'EMAIL_ALREADY_EXISTS' });
      return;
    }

    if (error instanceof Error && error.message === 'Unauthorized') {
      res.status(401).json({ message: error.message });
      return;
    }

    next(error);
  }
});

authRouter.post('/forgot-password', async (req, res, next) => {
  try {
    const input = forgotPasswordSchema.parse(req.body);
    const normalizedEmail = input.email.toLowerCase();

    const targetUser = await withStore((store) => {
      return store.users.find((user) => user.email.toLowerCase() === normalizedEmail) ?? null;
    });

    if (!targetUser) {
      res.status(202).json({
        message: 'If an account with that email exists, reset instructions have been sent.',
      });
      return;
    }

    const token = createPasswordResetToken();
    await mutateStore((store) => {
      const user = store.users.find((entry) => entry.id === targetUser.id);
      if (!user) {
        return;
      }

      user.resetPasswordTokenHash = token.tokenHash;
      user.resetPasswordTokenExpiresAt = token.expiresAt;
    });

    const resetUrl = `${PASSWORD_RESET_URL_BASE}/${encodeURIComponent(token.rawToken)}`;
    await sendPasswordResetEmail({ to: targetUser.email, resetUrl });

    res.status(202).json({
      message: 'If an account with that email exists, reset instructions have been sent.',
    });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/reset-password/:token', async (req, res, next) => {
  try {
    const token = resetTokenSchema.parse(req.params.token);
    const input = resetPasswordSchema.parse(req.body);
    const tokenHash = hashResetToken(token);

    const resetResult = await mutateStore((store) => {
      const now = Date.now();
      const user = store.users.find((entry) => {
        if (!entry.resetPasswordTokenHash || !entry.resetPasswordTokenExpiresAt) {
          return false;
        }

        return entry.resetPasswordTokenHash === tokenHash && new Date(entry.resetPasswordTokenExpiresAt).getTime() > now;
      });

      if (!user) {
        return false;
      }

      user.passwordHash = hashPassword(input.password);
      user.resetPasswordTokenHash = undefined;
      user.resetPasswordTokenExpiresAt = undefined;
      return true;
    });

    if (!resetResult) {
      res.status(400).json({
        message: 'This password reset link is invalid or has expired.',
        code: 'INVALID_OR_EXPIRED_RESET_TOKEN',
      });
      return;
    }

    res.json({ message: 'Password reset successful.' });
  } catch (error) {
    next(error);
  }
});
