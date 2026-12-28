/**
 * Error codes the API can return.
 *
 * Mirrors `ErrorCode` in the API's domain layer. Kept as a plain union rather
 * than imported, because the two apps build independently; the API's Swagger
 * document is the contract, and `ApiErrorTranslator` falls back gracefully when
 * a code arrives that this list has not caught up with yet.
 */
export type ApiErrorCode =
  // Generic
  | 'ERR_UNEXPECTED'
  | 'ERR_NOT_FOUND'
  | 'ERR_FORBIDDEN'
  | 'ERR_UNAUTHORIZED'
  | 'ERR_VALIDATION_FAILED'
  | 'ERR_RATE_LIMITED'
  // Identity & access
  | 'ERR_INVALID_CREDENTIALS'
  | 'ERR_ACCOUNT_DISABLED'
  | 'ERR_SESSION_EXPIRED'
  | 'ERR_SESSION_REVOKED'
  | 'ERR_PASSWORD_CHANGE_REQUIRED'
  | 'ERR_CURRENT_PASSWORD_WRONG'
  | 'ERR_TOTP_REQUIRED'
  | 'ERR_TOTP_INVALID'
  | 'ERR_TOTP_ALREADY_ENABLED'
  | 'ERR_USERNAME_TAKEN'
  | 'ERR_CANNOT_DISABLE_SELF'
  | 'ERR_CANNOT_DEMOTE_SELF'
  | 'ERR_CANNOT_DELETE_SELF'
  // Patient
  | 'ERR_PATIENT_NOT_FOUND'
  | 'ERR_FILE_NUMBER_TAKEN'
  | 'ERR_FILE_NUMBER_INVALID'
  | 'ERR_PATIENT_MODIFIED'
  | 'ERR_PATIENT_HAS_APPOINTMENTS'
  // Registries
  | 'ERR_REGISTRY_CASE_NOT_FOUND'
  | 'ERR_REGISTRY_NUMBER_TAKEN'
  | 'ERR_REGISTRY_CASE_MODIFIED'
  | 'ERR_IMPLANT_CASE_EXISTS'
  | 'ERR_SURGERY_ITEM_NOT_FOUND'
  | 'ERR_SURGERY_ITEM_MODIFIED'
  // Lab work
  | 'ERR_LAB_NOT_FOUND'
  | 'ERR_LAB_NAME_TAKEN'
  | 'ERR_LAB_CASE_NOT_FOUND'
  | 'ERR_LAB_CASE_MODIFIED'
  | 'ERR_LAB_CASE_MOVED'
  | 'ERR_LAB_CASE_NOTHING_TO_UNDO'
  // Inventory
  | 'ERR_INVENTORY_ITEM_NOT_FOUND'
  | 'ERR_INVENTORY_ITEM_EXISTS'
  | 'ERR_INVENTORY_ITEM_MODIFIED'
  | 'ERR_INVENTORY_INSUFFICIENT_STOCK'
  | 'ERR_INVENTORY_LOT_NOT_FOUND'
  | 'ERR_INVENTORY_LOT_EXISTS'
  | 'ERR_INVENTORY_LOT_REQUIRED'
  | 'ERR_INVENTORY_PATIENT_REQUIRED'
  | 'ERR_INVENTORY_PRICE_REQUIRED'
  | 'ERR_INVENTORY_TOOTH_REQUIRED'
  | 'ERR_INVENTORY_IMPLANT_ONE_TOOTH'
  | 'ERR_INVENTORY_NOTHING_TO_UNDO'
  | 'ERR_INVENTORY_LOT_EXPIRED'
  | 'ERR_INVENTORY_COUNT_UNTRACED'
  // Tariffs
  | 'ERR_TARIFF_NOT_FOUND'
  | 'ERR_TARIFF_MODIFIED'
  | 'ERR_TARIFF_TITLE_TAKEN'
  | 'ERR_TARIFF_RANGE_INVALID'
  // Insurance letters
  | 'ERR_INSURANCE_LETTER_TEMPLATE_NOT_FOUND'
  | 'ERR_INSURANCE_LETTER_TEMPLATE_MODIFIED'
  | 'ERR_INSURANCE_LETTER_TEMPLATE_TITLE_TAKEN'
  | 'ERR_INSURANCE_LETTER_NOT_FOUND'
  | 'ERR_LETTERHEAD_MODIFIED'
  // Appointments
  | 'ERR_APPOINTMENT_NOT_FOUND'
  | 'ERR_APPOINTMENT_MODIFIED'
  | 'ERR_APPOINTMENT_PAST_MIDNIGHT'
  | 'ERR_APPOINTMENT_LINK_UNAVAILABLE'
  | 'ERR_APPOINTMENT_PATIENT_BUSY'
  | 'ERR_APPOINTMENT_NOT_ARRIVED'
  | 'ERR_APPOINTMENT_HAS_TREATMENTS'
  | 'ERR_DENTIST_NAME_TAKEN'
  // Text messages
  | 'ERR_SMS_NOT_CONFIGURED'
  | 'ERR_SMS_TOKEN_REQUIRED'
  | 'ERR_SMS_TOKEN_REFUSED'
  | 'ERR_SMS_TEXT_INVALID'
  // Value objects
  | 'ERR_NATIONAL_ID_LENGTH'
  | 'ERR_NATIONAL_ID_CHECKSUM'
  | 'ERR_MOBILE_INVALID'
  | 'ERR_PHONE_INVALID'
  // Jalali dates
  | 'ERR_DATE_EMPTY'
  | 'ERR_DATE_UNKNOWN_FORMAT'
  | 'ERR_DATE_NON_NUMERIC'
  | 'ERR_DATE_AMBIGUOUS_YEAR'
  | 'ERR_DATE_YEAR_OUT_OF_RANGE'
  | 'ERR_DATE_MONTH_INVALID'
  | 'ERR_DATE_DAY_INVALID'
  | 'ERR_DATE_NOT_ON_CALENDAR'
  // Catalogue
  | 'ERR_UNKNOWN_TREATMENT_CODE'
  | 'ERR_SORT_FIELD_UNSUPPORTED';

/** Values the API sends for interpolation, e.g. `{ fileNo: '11559' }`. */
export type ApiErrorParams = Readonly<Record<string, string | number>>;

/** The error body every endpoint returns. */
export interface ApiErrorBody {
  statusCode: number;
  code: ApiErrorCode | string;
  params: ApiErrorParams;
  /** English, for developers. Never shown to the user. */
  message: string;
  fieldErrors?: Record<string, { code: string; params: ApiErrorParams }[]>;
  path: string;
  timestamp: string;
}
