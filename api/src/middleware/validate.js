import ApiError from '../utils/ApiError.js';

export default function validate(schema, source = 'body') {
  return function (req, res, next) {
    const data = source === 'query' ? req.query : req.body;
    const result = schema.safeParse(data);
    if (!result.success) {
      const messages = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
      return next(new ApiError(400, messages.join('; ')));
    }
    if (source === 'query') {
      req.validatedQuery = result.data;
    } else {
      req.validatedBody = result.data;
    }
    next();
  };
}
