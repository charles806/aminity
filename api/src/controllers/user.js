import * as userService from '../services/user.js';

export async function getAll(req, res, next) {
  try {
    const users = await userService.getAll();
    res.json({ success: true, data: users });
  } catch (err) {
    next(err);
  }
}

export async function getById(req, res, next) {
  try {
    const user = await userService.getById(req.params.id);
    res.json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
}
