import User from "../models/user";
import ApiError from "../utils/ApiError";

export async function getAll() {
  return User.find();
}

export async function getById(id) {
  const user = await User.findById(id);
  if (!user) throw new ApiError(404, "User not found");
  return user;
}

export async function create(data) {
  return User.create(data);
}

export async function update(id, data) {
  const user = await User.findByIdAndUpdate(id, data, {
    new: true,
    runValidators: true,
  });
  if (!user) throw new ApiError(404, "User not found");
  return user;
}

export async function remove(id) {
  const user = await User.findByIdAndDelete(id);
  if (!user) throw new ApiError(404, "User not found");
  return user;
}
