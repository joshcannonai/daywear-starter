import { BUNDLED_SEED_META, getBundledOwnedCatalog, getBundledWishlistCatalog } from '../platform/seed-catalogs.js';

function main() {
  const owned = getBundledOwnedCatalog();
  const wishlist = getBundledWishlistCatalog();
  if (owned.length !== BUNDLED_SEED_META.ownedCount || wishlist.length !== BUNDLED_SEED_META.wishlistCount) {
    console.error('Bundled demo seed catalog metadata mismatch.');
    process.exit(1);
  }
  console.log(
    JSON.stringify({
      mode: 'verified',
      ownedCount: owned.length,
      wishlistCount: wishlist.length,
    }),
  );
}

if (import.meta.main) {
  main();
}
