import User from "../models/user.js";
import ApiError from "../utils/ApiError.js";

export async function getAll() {
  return User.find({ isDeleted: false }).select('-password');
}

export async function getById(id) {
  const user = await User.findOne({ _id: id, isDeleted: false }).select('-password');
  if (!user) throw new ApiError(404, "User not found");
  return user;
}
