import User from "../models/User.js";

export const CREDIT_COSTS = {
  interview: 3,
  atsScan: 1,
};

/**
 * Atomically deducts credits ONLY if the balance is high enough.
 * The check and the deduction happen in a single MongoDB update, so two
 * parallel requests can never both spend the same credits.
 *
 * @returns {Promise<number|null>} the new balance, or null if not enough credits
 */
export const spendCredits = async (userId, amount) => {
  const user = await User.findOneAndUpdate(
    { _id: userId, credits: { $gte: amount } },
    { $inc: { credits: -amount } },
    { new: true }
  ).select("credits");
  return user ? user.credits : null;
};
