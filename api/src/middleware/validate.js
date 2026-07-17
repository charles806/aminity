import ApiError from '../utils/ApiError.js';

export default function validate(schema) {
  return function (req, res, next) {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const messages = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
      return next(new ApiError(400, messages.join('; ')));
    }
    req.validatedBody = result.data;
    next();
  };
}
