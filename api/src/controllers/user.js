import { getAll, getById, create, update, remove } from '../services/user';

export async function getAll(req, res, next) {
  try {
    const users = await getAll();
    res.json({ success: true, data: users });
  } catch (err) {
    next(err);
  }
}

export async function getById(req, res, next) {
  try {
    const user = await getById(req.params.id);
    res.json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const user = await create(req.body);
    res.status(201).json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const user = await update(req.params.id, req.body);
    res.json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
}

export async function remove(req, res, next) {
  try {
    await remove(req.params.id);
    res.json({ success: true, message: 'User deleted' });
  } catch (err) {
    next(err);
  }
}
