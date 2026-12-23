import type { QColumnType } from "../q-column-type";

/**
 * A column of a result, as described by its driver.
 */
export type DriverColumn = {
  name: string;
  type: QColumnType;
  /** Only set when the driver tells that the column can be null. */
  nullable?: true;
  sqlType: string;
  typeId?: number;
};
