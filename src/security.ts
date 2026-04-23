import { RequestHandler } from 'express';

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

export const apiSecurityMiddleware: RequestHandler = (req, res, next) => {
  const isAuthRoute = /^\/(?:api\/)?(?:api\/)?auth(?:\/|$)/.test(req.path);
  if (isAuthRoute) {
    next();
    return;
  }

  const requireHttps = process.env.REQUIRE_HTTPS === 'true';
  if (requireHttps) {
    const forwardedProto = req.headers['x-forwarded-proto'];
    const isForwardedHttps = typeof forwardedProto === 'string' && forwardedProto.includes('https');

    if (!req.secure && !isForwardedHttps) {
      res.status(400).json({ message: 'HTTPS is required.' });
      return;
    }
  }

  const configuredBearerToken = process.env.API_BEARER_TOKEN?.trim();
  if (!configuredBearerToken) {
    next();
    return;
  }

  const requestBearerToken = parseBearerToken(req.header('authorization'));
  if (requestBearerToken !== configuredBearerToken) {
    res.status(401).json({ message: 'Unauthorized' });
    return;
  }

  next();
};
