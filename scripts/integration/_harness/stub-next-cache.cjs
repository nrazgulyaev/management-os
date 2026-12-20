const noop = () => {};
module.exports = {
  revalidatePath: noop, revalidateTag: noop, updateTag: noop, refresh: noop,
  unstable_noStore: noop, unstable_cache: (fn) => fn, cacheTag: noop, cacheLife: noop,
};
