/**
 * Stable, locale-independent identifiers for every failure this system can
 * report to a client.
 *
 * The API deliberately does **not** return prose. A Persian sentence baked into
 * a service couples the domain to one audience's language and leaves the
 * frontend unable to render anything else. Clients receive a code plus the
 * parameters needed to interpolate it, and choose their own wording.
 *
 * Values are stable strings, not ordinals: they appear in client code and in
 * logs, so renumbering must never silently change meaning.
 */
export enum ErrorCode {
  // -- Generic ---------------------------------------------------------
  Unexpected = 'ERR_UNEXPECTED',
  NotFound = 'ERR_NOT_FOUND',
  Forbidden = 'ERR_FORBIDDEN',
  Unauthorized = 'ERR_UNAUTHORIZED',
  ValidationFailed = 'ERR_VALIDATION_FAILED',
  RateLimited = 'ERR_RATE_LIMITED',

  // -- Identity & access ------------------------------------------------
  InvalidCredentials = 'ERR_INVALID_CREDENTIALS',
  AccountDisabled = 'ERR_ACCOUNT_DISABLED',
  SessionExpired = 'ERR_SESSION_EXPIRED',
  SessionRevoked = 'ERR_SESSION_REVOKED',
  PasswordChangeRequired = 'ERR_PASSWORD_CHANGE_REQUIRED',
  CurrentPasswordWrong = 'ERR_CURRENT_PASSWORD_WRONG',
  UsernameTaken = 'ERR_USERNAME_TAKEN',
  CannotDisableSelf = 'ERR_CANNOT_DISABLE_SELF',
  CannotDemoteSelf = 'ERR_CANNOT_DEMOTE_SELF',
  CannotDeleteSelf = 'ERR_CANNOT_DELETE_SELF',
  /** The password was right; the account also asks for an authenticator code. */
  TotpRequired = 'ERR_TOTP_REQUIRED',
  /** That code is not the authenticator's, or was already used. */
  TotpInvalid = 'ERR_TOTP_INVALID',
  /** Two-step sign-in is already on; turn it off before setting it up again. */
  TotpAlreadyEnabled = 'ERR_TOTP_ALREADY_ENABLED',

  // -- Patient ----------------------------------------------------------
  PatientNotFound = 'ERR_PATIENT_NOT_FOUND',
  FileNumberTaken = 'ERR_FILE_NUMBER_TAKEN',
  FileNumberInvalid = 'ERR_FILE_NUMBER_INVALID',
  /**
   * The record was saved by someone else after this client loaded it. The
   * client keeps the user's draft, reloads, and lets them decide.
   */
  PatientModified = 'ERR_PATIENT_MODIFIED',
  /**
   * The file cannot be archived while its patient is booked: the visit would
   * stay on the schedule with nobody's file behind it. `params.day` and
   * `params.time` are the next one, for staff to cancel or move first.
   */
  PatientHasAppointments = 'ERR_PATIENT_HAS_APPOINTMENTS',

  // -- Registries -------------------------------------------------------
  RegistryCaseNotFound = 'ERR_REGISTRY_CASE_NOT_FOUND',
  RegistryNumberTaken = 'ERR_REGISTRY_NUMBER_TAKEN',
  /** As {@link ErrorCode.PatientModified}, for a register case. */
  RegistryCaseModified = 'ERR_REGISTRY_CASE_MODIFIED',
  /**
   * The patient already has an implant file, and a patient has only one: a
   * second is not opened, linked or restored for them. `params.registryNo`
   * is the file they have.
   */
  ImplantCaseExists = 'ERR_IMPLANT_CASE_EXISTS',
  SurgeryItemNotFound = 'ERR_SURGERY_ITEM_NOT_FOUND',
  /** As {@link ErrorCode.PatientModified}, for a surgery-list row. */
  SurgeryItemModified = 'ERR_SURGERY_ITEM_MODIFIED',

  // -- Lab work ---------------------------------------------------------
  LabNotFound = 'ERR_LAB_NOT_FOUND',
  LabNameTaken = 'ERR_LAB_NAME_TAKEN',
  LabCaseNotFound = 'ERR_LAB_CASE_NOT_FOUND',
  /** As {@link ErrorCode.PatientModified}, for a lab case. */
  LabCaseModified = 'ERR_LAB_CASE_MODIFIED',
  /**
   * The case is no longer where this move starts from — someone else has
   * received, sent or delivered it meanwhile. `params.stage` is where it is.
   */
  LabCaseMoved = 'ERR_LAB_CASE_MOVED',
  /** Undo on a case that has only its first trip: archive it instead. */
  LabCaseNothingToUndo = 'ERR_LAB_CASE_NOTHING_TO_UNDO',

  // -- Inventory --------------------------------------------------------
  InventoryItemNotFound = 'ERR_INVENTORY_ITEM_NOT_FOUND',
  /**
   * An active item with the same category, name, brand and specification
   * already exists; stock of one thing must not be split across two rows.
   * `params.id` is the existing item.
   */
  InventoryItemExists = 'ERR_INVENTORY_ITEM_EXISTS',
  /** As {@link ErrorCode.PatientModified}, for an inventory item. */
  InventoryItemModified = 'ERR_INVENTORY_ITEM_MODIFIED',
  /**
   * More taken out than is on the shelf — or in the batch named.
   * `params.available` is what there is.
   */
  InventoryInsufficientStock = 'ERR_INVENTORY_INSUFFICIENT_STOCK',
  InventoryLotNotFound = 'ERR_INVENTORY_LOT_NOT_FOUND',
  /** A batch corrected to the lot and expiry of another batch of the same item. */
  InventoryLotExists = 'ERR_INVENTORY_LOT_EXISTS',
  /**
   * A delivery of an implant, graft or membrane without the lot and expiry
   * printed on it — what a recall is traced by.
   */
  InventoryLotRequired = 'ERR_INVENTORY_LOT_REQUIRED',
  /**
   * An implant used without naming the patient it went into: it goes into
   * their implant file, so the use has to say whose it is.
   */
  InventoryPatientRequired = 'ERR_INVENTORY_PATIENT_REQUIRED',
  /**
   * An item sold to patients taken out with no price on the tariff list and
   * none sent: the sale shows in the patient's file by its price. Zero is a
   * price; none is not.
   */
  InventoryPriceRequired = 'ERR_INVENTORY_PRICE_REQUIRED',
  /**
   * An implant used without the tooth it goes into: the follow-up and the
   * patient's implant file are kept by tooth.
   */
  InventoryToothRequired = 'ERR_INVENTORY_TOOTH_REQUIRED',
  /**
   * An implant's use naming more than one tooth, or taking more than one
   * implant: each use is one implant into one tooth, and the day's others are
   * uses of their own, joined on the patient's one follow-up.
   */
  InventoryImplantOneTooth = 'ERR_INVENTORY_IMPLANT_ONE_TOOTH',
  /** Undo on an item with no stock card line to take back. */
  InventoryNothingToUndo = 'ERR_INVENTORY_NOTHING_TO_UNDO',
  /**
   * An implant, graft or membrane whose first-expiring batch is past its
   * date, used without naming the batch: the box has to be picked on purpose.
   */
  InventoryLotExpired = 'ERR_INVENTORY_LOT_EXPIRED',
  /**
   * A count finding more implants, grafts or membranes than recorded, with
   * no lot to put them in: they come in as a delivery, with the lot printed
   * on the box.
   */
  InventoryCountUntraced = 'ERR_INVENTORY_COUNT_UNTRACED',

  // -- Tariffs ----------------------------------------------------------
  TariffNotFound = 'ERR_TARIFF_NOT_FOUND',
  /** As {@link ErrorCode.PatientModified}, for a line of the price list. */
  TariffModified = 'ERR_TARIFF_MODIFIED',
  /** Another line already has this title: one service, one price. `params.title`. */
  TariffTitleTaken = 'ERR_TARIFF_TITLE_TAKEN',
  /** A top price with no price under it, or one below its own bottom. */
  TariffRangeInvalid = 'ERR_TARIFF_RANGE_INVALID',

  // -- Insurance letters ------------------------------------------------
  InsuranceLetterTemplateNotFound = 'ERR_INSURANCE_LETTER_TEMPLATE_NOT_FOUND',
  /** As {@link ErrorCode.PatientModified}, for an insurance letter draft. */
  InsuranceLetterTemplateModified = 'ERR_INSURANCE_LETTER_TEMPLATE_MODIFIED',
  /** Another insurance letter draft already has this title. `params.title`. */
  InsuranceLetterTemplateTitleTaken = 'ERR_INSURANCE_LETTER_TEMPLATE_TITLE_TAKEN',
  InsuranceLetterNotFound = 'ERR_INSURANCE_LETTER_NOT_FOUND',
  /** As {@link ErrorCode.PatientModified}, for the clinic's letterhead. */
  LetterheadModified = 'ERR_LETTERHEAD_MODIFIED',

  // -- Appointments -----------------------------------------------------
  AppointmentNotFound = 'ERR_APPOINTMENT_NOT_FOUND',
  /** As {@link ErrorCode.PatientModified}, for an appointment. */
  AppointmentModified = 'ERR_APPOINTMENT_MODIFIED',
  /** The appointment would run past midnight. */
  AppointmentPastMidnight = 'ERR_APPOINTMENT_PAST_MIDNIGHT',
  /**
   * The lab case is not back at the clinic, or the follow-up is closed or
   * already has an appointment: there is nothing for this booking to hold.
   */
  AppointmentLinkUnavailable = 'ERR_APPOINTMENT_LINK_UNAVAILABLE',
  /** The patient has another visit at that hour, from `params.time`. */
  AppointmentPatientBusy = 'ERR_APPOINTMENT_PATIENT_BUSY',
  /** Work is recorded only on a visit the patient came to, and that has their file. */
  AppointmentNotArrived = 'ERR_APPOINTMENT_NOT_ARRIVED',
  /** The visit has work recorded on it, to be taken back before it is unmarked. */
  AppointmentHasTreatments = 'ERR_APPOINTMENT_HAS_TREATMENTS',
  /** Another dentist is already listed under this name. `params.name`. */
  DentistNameTaken = 'ERR_DENTIST_NAME_TAKEN',

  // -- Text messages ----------------------------------------------------
  /** No provider is connected yet, or its token no longer opens. */
  SmsNotConfigured = 'ERR_SMS_NOT_CONFIGURED',
  SmsTokenRequired = 'ERR_SMS_TOKEN_REQUIRED',
  /** The provider does not accept the token. */
  SmsTokenRefused = 'ERR_SMS_TOKEN_REFUSED',
  /** The text has a `{…}` that nothing fills in, or an invitation names a visit's day or hour. */
  SmsTextInvalid = 'ERR_SMS_TEXT_INVALID',

  // -- Value objects ----------------------------------------------------
  NationalIdLength = 'ERR_NATIONAL_ID_LENGTH',
  NationalIdChecksum = 'ERR_NATIONAL_ID_CHECKSUM',
  MobileInvalid = 'ERR_MOBILE_INVALID',
  PhoneInvalid = 'ERR_PHONE_INVALID',

  // -- Jalali dates -----------------------------------------------------
  DateEmpty = 'ERR_DATE_EMPTY',
  DateUnknownFormat = 'ERR_DATE_UNKNOWN_FORMAT',
  DateNonNumeric = 'ERR_DATE_NON_NUMERIC',
  DateAmbiguousYear = 'ERR_DATE_AMBIGUOUS_YEAR',
  DateYearOutOfRange = 'ERR_DATE_YEAR_OUT_OF_RANGE',
  DateMonthInvalid = 'ERR_DATE_MONTH_INVALID',
  DateDayInvalid = 'ERR_DATE_DAY_INVALID',
  DateNotOnCalendar = 'ERR_DATE_NOT_ON_CALENDAR',

  // -- Catalogue --------------------------------------------------------
  UnknownTreatmentCode = 'ERR_UNKNOWN_TREATMENT_CODE',
  SortFieldUnsupported = 'ERR_SORT_FIELD_UNSUPPORTED',

  // -- Data exchange ----------------------------------------------------
  /** The upload could not be parsed as a workbook at all. */
  WorkbookUnreadable = 'ERR_WORKBOOK_UNREADABLE',
  /** A workbook parsed, but holds none of the sheets this app knows. */
  WorkbookSheetsMissing = 'ERR_WORKBOOK_SHEETS_MISSING',
  /**
   * The record changed after the preview was taken, so applying would
   * overwrite an edit the reviewer never saw. The caller re-previews.
   */
  ReconcileConflict = 'ERR_RECONCILE_CONFLICT',
  /** A field name that is not one this reconcile is allowed to write. */
  ReconcileFieldUnknown = 'ERR_RECONCILE_FIELD_UNKNOWN',
}

/** Values interpolated into a rendered message, e.g. `{ fileNo: '11559' }`. */
export type ErrorParams = Readonly<Record<string, string | number>>;
