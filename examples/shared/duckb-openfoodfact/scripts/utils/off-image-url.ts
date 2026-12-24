export type OffImageSize = "100" | "400" | "full";

/**
 * Open Food Facts image url from a barcode and a raw image id
 * (`front_image_id` in food-europe-with-image.parquet). Returns null when there is no image.
 *
 * @example
 * ```typescript
 * offImageUrl("0000101019680", 1);
 * // https://images.openfoodfacts.org/images/products/000/010/101/9680/1.400.jpg
 * ```
 */
export const offImageUrl = (
  code: string,
  imageId: number | null,
  size: OffImageSize = "400"
): string | null => {
  if (imageId === null) {
    return null;
  }
  const c = code.padStart(13, "0");
  const path = `${c.slice(0, 3)}/${c.slice(3, 6)}/${c.slice(6, 9)}/${c.slice(9)}`;
  const suffix = size === "full" ? "" : `.${size}`;
  return `https://images.openfoodfacts.org/images/products/${path}/${imageId}${suffix}.jpg`;
};
