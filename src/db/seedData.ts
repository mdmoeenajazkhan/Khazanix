import {
  DEFAULT_HOUSEHOLD_ID,
  type Account,
  type Attachment,
  type Category,
  type DatabaseSnapshot,
  type Household,
  type HouseholdMember,
  type RecurringRenewal,
  type Transaction,
} from '../types/domain';
import { addDaysIsoDate } from '../utils/finance';
import { createSyncMetadata, nowIsoUtc } from '../utils/sync';

/**
 * Stable deterministic UUIDs for base catalog items and sample seed rows.
 * Using stable UUIDs makes re-seeding idempotent and ensures zero duplicates on JSON import.
 */
export const BASE_IDS = {
  household: DEFAULT_HOUSEHOLD_ID,
  memberMe: '00000000-0000-4000-8000-000000000001',
  memberSpouse: '00000000-0000-4000-8000-000000000002',

  accBank: '10000000-0000-4000-8000-000000000001',
  accCard: '10000000-0000-4000-8000-000000000002',
  accCash: '10000000-0000-4000-8000-000000000003',
  accUpi: '10000000-0000-4000-8000-000000000004',

  // Root Categories
  catIncome: '20000000-0000-4000-8000-000000000001',
  catInsurance: '20000000-0000-4000-8000-000000000010',
  catAuto: '20000000-0000-4000-8000-000000000020',
  catTravel: '20000000-0000-4000-8000-000000000030',
  catHome: '20000000-0000-4000-8000-000000000040',
  catHealthcare: '20000000-0000-4000-8000-000000000050',

  // Subcategories
  catSalary: '20000000-0000-4000-8000-000000000002',
  catBonus: '20000000-0000-4000-8000-000000000003',

  catInsTerm: '20000000-0000-4000-8000-000000000011',
  catInsMedical: '20000000-0000-4000-8000-000000000012',
  catInsVehicle: '20000000-0000-4000-8000-000000000013',

  catAutoService: '20000000-0000-4000-8000-000000000021',
  catAutoFuel: '20000000-0000-4000-8000-000000000022',
  catAutoTolls: '20000000-0000-4000-8000-000000000023',
  catAutoRepairs: '20000000-0000-4000-8000-000000000024',
  catAutoPuc: '20000000-0000-4000-8000-000000000025',

  catTravelFlights: '20000000-0000-4000-8000-000000000031',
  catTravelTrains: '20000000-0000-4000-8000-000000000032',
  catTravelHotels: '20000000-0000-4000-8000-000000000033',
  catTravelLocal: '20000000-0000-4000-8000-000000000034',
  catTravelFood: '20000000-0000-4000-8000-000000000035',

  catHomeRent: '20000000-0000-4000-8000-000000000041',
  catHomeGroceries: '20000000-0000-4000-8000-000000000042',
  catHomeUtilities: '20000000-0000-4000-8000-000000000043',

  catHealthConsult: '20000000-0000-4000-8000-000000000051',
  catHealthMeds: '20000000-0000-4000-8000-000000000052',
} as const;

export function buildBaseCatalog(timestamp: string = nowIsoUtc()): Pick<
  DatabaseSnapshot,
  'households' | 'household_members' | 'accounts' | 'categories'
> {
  const households: Household[] = [
    {
      ...createSyncMetadata({ id: BASE_IDS.household, updated_at: timestamp, created_by: 'me' }),
      name: 'Our Family Finance',
      currency_code: 'INR',
      currency_symbol: '₹',
    },
  ];

  const household_members: HouseholdMember[] = [
    {
      ...createSyncMetadata({ id: BASE_IDS.memberMe, updated_at: timestamp, created_by: 'me' }),
      member_key: 'me',
      display_name: 'Me',
      role: 'owner',
    },
    {
      ...createSyncMetadata({ id: BASE_IDS.memberSpouse, updated_at: timestamp, created_by: 'me' }),
      member_key: 'spouse',
      display_name: 'Spouse',
      role: 'partner',
    },
  ];

  const accounts: Account[] = [
    {
      ...createSyncMetadata({ id: BASE_IDS.accBank, updated_at: timestamp, created_by: 'me' }),
      name: 'HDFC Salary Bank',
      type: 'bank',
      institution: 'HDFC Bank',
      opening_balance: 185000,
      last4: '4821',
      is_sample: 0,
    },
    {
      ...createSyncMetadata({ id: BASE_IDS.accCard, updated_at: timestamp, created_by: 'me' }),
      name: 'ICICI Coral Card',
      type: 'credit_card',
      institution: 'ICICI Bank',
      opening_balance: 0,
      last4: '9042',
      is_sample: 0,
    },
    {
      ...createSyncMetadata({ id: BASE_IDS.accUpi, updated_at: timestamp, created_by: 'me' }),
      name: 'GPay UPI',
      type: 'upi',
      institution: 'UPI',
      opening_balance: 12000,
      last4: null,
      is_sample: 0,
    },
    {
      ...createSyncMetadata({ id: BASE_IDS.accCash, updated_at: timestamp, created_by: 'spouse' }),
      name: 'Wallet Cash',
      type: 'cash',
      institution: null,
      opening_balance: 4500,
      last4: null,
      is_sample: 0,
    },
  ];

  const cat = (
    id: string,
    name: string,
    kind: 'income' | 'expense',
    parent_id: string | null,
    icon: string,
    color: string
  ): Category => ({
    ...createSyncMetadata({ id, updated_at: timestamp, created_by: 'me' }),
    name,
    kind,
    parent_id,
    icon,
    color,
    is_sample: 0,
  });

  const categories: Category[] = [
    // Income
    cat(BASE_IDS.catIncome, 'Income', 'income', null, 'trending-up-outline', '#34D399'),
    cat(BASE_IDS.catSalary, 'Salary', 'income', BASE_IDS.catIncome, 'briefcase-outline', '#34D399'),
    cat(BASE_IDS.catBonus, 'Bonus & Side Income', 'income', BASE_IDS.catIncome, 'sparkles-outline', '#10B981'),

    // Insurance
    cat(BASE_IDS.catInsurance, 'Insurance', 'expense', null, 'shield-checkmark-outline', '#A78BFA'),
    cat(BASE_IDS.catInsTerm, 'Term Life', 'expense', BASE_IDS.catInsurance, 'shield-outline', '#A78BFA'),
    cat(BASE_IDS.catInsMedical, 'Medical', 'expense', BASE_IDS.catInsurance, 'medkit-outline', '#8B5CF6'),
    cat(BASE_IDS.catInsVehicle, 'Vehicle', 'expense', BASE_IDS.catInsurance, 'car-outline', '#C084FC'),

    // Auto & Vehicle
    cat(BASE_IDS.catAuto, 'Auto & Vehicle', 'expense', null, 'car-sport-outline', '#FBBF24'),
    cat(BASE_IDS.catAutoService, 'Service', 'expense', BASE_IDS.catAuto, 'build-outline', '#FBBF24'),
    cat(BASE_IDS.catAutoFuel, 'Fuel', 'expense', BASE_IDS.catAuto, 'flame-outline', '#F59E0B'),
    cat(BASE_IDS.catAutoTolls, 'Tolls', 'expense', BASE_IDS.catAuto, 'trail-sign-outline', '#FCD34D'),
    cat(BASE_IDS.catAutoRepairs, 'Repairs', 'expense', BASE_IDS.catAuto, 'construct-outline', '#D97706'),
    cat(BASE_IDS.catAutoPuc, 'PUC', 'expense', BASE_IDS.catAuto, 'document-text-outline', '#FDE68A'),

    // Travel
    cat(BASE_IDS.catTravel, 'Travel', 'expense', null, 'airplane-outline', '#38BDF8'),
    cat(BASE_IDS.catTravelFlights, 'Flights', 'expense', BASE_IDS.catTravel, 'airplane-outline', '#38BDF8'),
    cat(BASE_IDS.catTravelTrains, 'Trains', 'expense', BASE_IDS.catTravel, 'train-outline', '#0EA5E9'),
    cat(BASE_IDS.catTravelHotels, 'Hotels', 'expense', BASE_IDS.catTravel, 'bed-outline', '#60A5FA'),
    cat(BASE_IDS.catTravelLocal, 'Local', 'expense', BASE_IDS.catTravel, 'navigate-outline', '#22D3EE'),
    cat(BASE_IDS.catTravelFood, 'Food', 'expense', BASE_IDS.catTravel, 'restaurant-outline', '#7DD3FC'),

    // Home & Living
    cat(BASE_IDS.catHome, 'Home & Living', 'expense', null, 'home-outline', '#FB7185'),
    cat(BASE_IDS.catHomeRent, 'Rent & Maintenance', 'expense', BASE_IDS.catHome, 'home-outline', '#FB7185'),
    cat(BASE_IDS.catHomeGroceries, 'Groceries', 'expense', BASE_IDS.catHome, 'cart-outline', '#F43F5E'),
    cat(BASE_IDS.catHomeUtilities, 'Utilities', 'expense', BASE_IDS.catHome, 'flash-outline', '#FDA4AF'),

    // Healthcare
    cat(BASE_IDS.catHealthcare, 'Healthcare', 'expense', null, 'heart-outline', '#2DD4BF'),
    cat(BASE_IDS.catHealthConsult, 'Consultations', 'expense', BASE_IDS.catHealthcare, 'fitness-outline', '#2DD4BF'),
    cat(BASE_IDS.catHealthMeds, 'Medicines', 'expense', BASE_IDS.catHealthcare, 'bandage-outline', '#14B8A6'),
  ];

  return { households, household_members, accounts, categories };
}

export function buildSampleData(referenceDate: Date = new Date()): {
  transactions: Transaction[];
  recurring_renewals: RecurringRenewal[];
  attachments: Attachment[];
} {
  const ts = nowIsoUtc();

  const renMedicalId = '30000000-0000-4000-8000-000000000001';
  const renTermId = '30000000-0000-4000-8000-000000000002';
  const renCarServiceId = '30000000-0000-4000-8000-000000000003';
  const renVehicleInsId = '30000000-0000-4000-8000-000000000004';
  const renBroadbandId = '30000000-0000-4000-8000-000000000005';

  const recurring_renewals: RecurringRenewal[] = [
    {
      ...createSyncMetadata({ id: renCarServiceId, updated_at: ts, created_by: 'me' }),
      title: 'Car Annual Service (Hyundai Creta)',
      category_id: BASE_IDS.catAutoService,
      account_id: BASE_IDS.accCard,
      amount: 14500,
      frequency: 'annual',
      next_due_date: addDaysIsoDate(referenceDate, 16),
      auto_debit: 0,
      provider: 'Hyundai Service Center',
      policy_number: 'SRV-2026-8841',
      notes: 'Synthetic oil change, brake pads check, AC filter.',
      last_paid_at: addDaysIsoDate(referenceDate, -349),
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: renMedicalId, updated_at: ts, created_by: 'me' }),
      title: 'Family Floater Medical Insurance',
      category_id: BASE_IDS.catInsMedical,
      account_id: BASE_IDS.accBank,
      amount: 32000,
      frequency: 'annual',
      next_due_date: addDaysIsoDate(referenceDate, 27),
      auto_debit: 0,
      provider: 'HDFC ERGO Optima Secure',
      policy_number: 'MED-992814-FAM',
      notes: '₹15L base cover + restore benefit. Check 80D receipt.',
      last_paid_at: addDaysIsoDate(referenceDate, -338),
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: renBroadbandId, updated_at: ts, created_by: 'spouse' }),
      title: 'Home Fiber Broadband Plan',
      category_id: BASE_IDS.catHomeUtilities,
      account_id: BASE_IDS.accUpi,
      amount: 4200,
      frequency: 'quarterly',
      next_due_date: addDaysIsoDate(referenceDate, 39),
      auto_debit: 1,
      provider: 'ACT Fibernet',
      policy_number: 'ACT-440912',
      notes: '300 Mbps quarterly renewal.',
      last_paid_at: addDaysIsoDate(referenceDate, -51),
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: renTermId, updated_at: ts, created_by: 'me' }),
      title: 'Term Life Insurance Premium',
      category_id: BASE_IDS.catInsTerm,
      account_id: BASE_IDS.accBank,
      amount: 24000,
      frequency: 'annual',
      next_due_date: addDaysIsoDate(referenceDate, 52),
      auto_debit: 1,
      provider: 'ICICI Prudential iProtect Smart',
      policy_number: 'TERM-7731094',
      notes: 'Auto-debit enabled from HDFC Salary Bank.',
      last_paid_at: addDaysIsoDate(referenceDate, -313),
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: renVehicleInsId, updated_at: ts, created_by: 'me' }),
      title: 'Comprehensive Vehicle Insurance',
      category_id: BASE_IDS.catInsVehicle,
      account_id: BASE_IDS.accCard,
      amount: 16800,
      frequency: 'annual',
      next_due_date: addDaysIsoDate(referenceDate, 114),
      auto_debit: 0,
      provider: 'Acko General Insurance',
      policy_number: 'VEH-5540219',
      notes: 'Zero-dep + engine protector. Compare NCB quotes before renewing.',
      last_paid_at: addDaysIsoDate(referenceDate, -251),
      is_sample: 1,
    },
  ];

  const txCarInvoiceId = '40000000-0000-4000-8000-000000000004';

  const transactions: Transaction[] = [
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000001', updated_at: ts, created_by: 'me' }),
      account_id: BASE_IDS.accBank,
      category_id: BASE_IDS.catSalary,
      type: 'income',
      amount: 145000,
      occurred_at: addDaysIsoDate(referenceDate, -24),
      title: 'Monthly Salary',
      notes: 'December net credit after PF & TDS.',
      trip_tag: null,
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000002', updated_at: ts, created_by: 'spouse' }),
      account_id: BASE_IDS.accBank,
      category_id: BASE_IDS.catSalary,
      type: 'income',
      amount: 88000,
      occurred_at: addDaysIsoDate(referenceDate, -22),
      title: 'Spouse Monthly Salary',
      notes: 'Household contribution credit.',
      trip_tag: null,
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000003', updated_at: ts, created_by: 'me' }),
      account_id: BASE_IDS.accBank,
      category_id: BASE_IDS.catHomeRent,
      type: 'expense',
      amount: 34000,
      occurred_at: addDaysIsoDate(referenceDate, -20),
      title: 'Apartment Rent & Maintenance',
      notes: 'Monthly society maintenance included.',
      trip_tag: null,
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: txCarInvoiceId, updated_at: ts, created_by: 'me' }),
      account_id: BASE_IDS.accCard,
      category_id: BASE_IDS.catAutoService,
      type: 'expense',
      amount: 8650,
      occurred_at: addDaysIsoDate(referenceDate, -16),
      title: 'Car Service & Wheel Alignment',
      notes: 'Periodic checkup invoice saved in Vault.',
      trip_tag: null,
      renewal_id: renCarServiceId,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000005', updated_at: ts, created_by: 'spouse' }),
      account_id: BASE_IDS.accUpi,
      category_id: BASE_IDS.catHomeGroceries,
      type: 'expense',
      amount: 6420,
      occurred_at: addDaysIsoDate(referenceDate, -13),
      title: 'Monthly Groceries & Staples',
      notes: 'Rice, dal, dry fruits, and fresh produce.',
      trip_tag: null,
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000006', updated_at: ts, created_by: 'me' }),
      account_id: BASE_IDS.accCard,
      category_id: BASE_IDS.catTravelFlights,
      type: 'expense',
      amount: 14800,
      occurred_at: addDaysIsoDate(referenceDate, -10),
      title: 'Goa Return Flights (2 Adults)',
      notes: 'IndiGo non-stop roundtrip.',
      trip_tag: 'Goa Trip 2026',
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000007', updated_at: ts, created_by: 'spouse' }),
      account_id: BASE_IDS.accCard,
      category_id: BASE_IDS.catTravelHotels,
      type: 'expense',
      amount: 18500,
      occurred_at: addDaysIsoDate(referenceDate, -9),
      title: 'Boutique Beach Resort (2 Nights)',
      notes: 'Includes breakfast, South Goa.',
      trip_tag: 'Goa Trip 2026',
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000008', updated_at: ts, created_by: 'me' }),
      account_id: BASE_IDS.accUpi,
      category_id: BASE_IDS.catTravelFood,
      type: 'expense',
      amount: 4650,
      occurred_at: addDaysIsoDate(referenceDate, -8),
      title: 'Goa Cafes & Seafood Dinner',
      notes: 'Weekend dining & beach shack.',
      trip_tag: 'Goa Trip 2026',
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000009', updated_at: ts, created_by: 'spouse' }),
      account_id: BASE_IDS.accCash,
      category_id: BASE_IDS.catTravelLocal,
      type: 'expense',
      amount: 2200,
      occurred_at: addDaysIsoDate(referenceDate, -8),
      title: 'Airport Cab & Scooter Rental',
      notes: 'Two-day scooter + drop to Mopa.',
      trip_tag: 'Goa Trip 2026',
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000010', updated_at: ts, created_by: 'me' }),
      account_id: BASE_IDS.accUpi,
      category_id: BASE_IDS.catAutoFuel,
      type: 'expense',
      amount: 3500,
      occurred_at: addDaysIsoDate(referenceDate, -5),
      title: 'Full Tank Petrol',
      notes: 'IndianOil XP95.',
      trip_tag: null,
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000011', updated_at: ts, created_by: 'spouse' }),
      account_id: BASE_IDS.accUpi,
      category_id: BASE_IDS.catHealthMeds,
      type: 'expense',
      amount: 1280,
      occurred_at: addDaysIsoDate(referenceDate, -3),
      title: 'Pharmacy & Vitamin Refill',
      notes: 'Monthly health essentials.',
      trip_tag: null,
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({
        id: '40000000-0000-4000-8000-000000000012',
        updated_at: ts,
        created_by: 'me',
        visibility: 'private',
      }),
      account_id: BASE_IDS.accCard,
      category_id: BASE_IDS.catHomeUtilities,
      type: 'expense',
      amount: 1999,
      occurred_at: addDaysIsoDate(referenceDate, -1),
      title: 'Anniversary Gift (Private Note)',
      notes: 'Marked private so it stays excluded in shared cloud sync.',
      trip_tag: null,
      renewal_id: null,
      is_sample: 1,
    },
  ];

  const attachments: Attachment[] = [
    {
      ...createSyncMetadata({ id: '50000000-0000-4000-8000-000000000001', updated_at: ts, created_by: 'me' }),
      title: 'Family Floater Medical Policy PDF',
      attachment_type: 'policy',
      linked_entity_type: 'renewal',
      linked_entity_id: renMedicalId,
      file_name: 'hdfc-ergo-family-floater-2026.pdf',
      mime_type: 'application/pdf',
      local_file_uri: null,
      provider: 'HDFC ERGO',
      policy_number: 'MED-992814-FAM',
      notes: 'Cashless TPA desk: 1800-2700-700. Attach actual PDF from Settings or Vault.',
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '50000000-0000-4000-8000-000000000002', updated_at: ts, created_by: 'me' }),
      title: 'Car Service Invoice — Dec 2026',
      attachment_type: 'invoice',
      linked_entity_type: 'transaction',
      linked_entity_id: txCarInvoiceId,
      file_name: 'hyundai-service-invoice-dec2026.jpg',
      mime_type: 'image/jpeg',
      local_file_uri: null,
      provider: 'Hyundai Service Center',
      policy_number: 'SRV-2026-8841',
      notes: 'Warranty check completed. Next service due in 10,000 km or 12 months.',
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '50000000-0000-4000-8000-000000000003', updated_at: ts, created_by: 'me' }),
      title: 'Term Life Insurance Schedule',
      attachment_type: 'policy',
      linked_entity_type: 'renewal',
      linked_entity_id: renTermId,
      file_name: 'icici-term-policy-schedule.pdf',
      mime_type: 'application/pdf',
      local_file_uri: null,
      provider: 'ICICI Prudential',
      policy_number: 'TERM-7731094',
      notes: 'Nominee updated. Sum assured details stored offline.',
      is_sample: 1,
    },
  ];

  return { transactions, recurring_renewals, attachments };
}
