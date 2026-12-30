import {
  DEFAULT_HOUSEHOLD_ID,
  DEFAULT_OWNER_MEMBER_ID,
  DEFAULT_SECOND_MEMBER_ID,
  type MemberId,
  type Account,
  type Attachment,
  type Category,
  type CategoryBudget,
  type DatabaseSnapshot,
  type Household,
  type HouseholdMember,
  type RecurringRenewal,
  type GoalContribution,
  type RecurringTemplate,
  type SavingsGoal,
  type Transaction,
  type WealthItem,
  type WorkspaceType,
} from '../types/domain';
import { addDaysIsoDate } from '../utils/finance';
import { createSyncMetadata, nowIsoUtc } from '../utils/sync';
import { deriveWorkspaceScopedId, WORKSPACE_ICONS } from '../utils/workspaces';

/**
 * Stable deterministic UUIDs for base catalog items and sample seed rows.
 * Using stable UUIDs makes re-seeding idempotent and ensures zero duplicates on JSON import.
 */
export const BASE_IDS = {
  household: DEFAULT_HOUSEHOLD_ID,
  memberOwner: DEFAULT_OWNER_MEMBER_ID,
  memberSecond: DEFAULT_SECOND_MEMBER_ID,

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

  // UI-3 root categories (DESIGN.md §5.11). Groceries stays under
  // Home & Living so existing entries keep their category; Food & Dining
  // covers eating out / delivery.
  catFood: '20000000-0000-4000-8000-000000000060',
  catFoodDining: '20000000-0000-4000-8000-000000000061',
  catFoodDelivery: '20000000-0000-4000-8000-000000000062',
  catShopping: '20000000-0000-4000-8000-000000000070',
  catEmi: '20000000-0000-4000-8000-000000000080',
  catInvestments: '20000000-0000-4000-8000-000000000090',
  catInvSip: '20000000-0000-4000-8000-000000000091',
  catInvPpf: '20000000-0000-4000-8000-000000000092',
  catInvStocks: '20000000-0000-4000-8000-000000000093',
  catSubscriptions: '20000000-0000-4000-8000-000000000100',
  catEducation: '20000000-0000-4000-8000-000000000110',
  catDomesticHelp: '20000000-0000-4000-8000-000000000120',
  catGifts: '20000000-0000-4000-8000-000000000130',
  catPersonalCare: '20000000-0000-4000-8000-000000000140',
  catKids: '20000000-0000-4000-8000-000000000150',
} as const;

export function buildBaseCatalog(timestamp: string = nowIsoUtc()): Pick<
  DatabaseSnapshot,
  'households' | 'household_members' | 'accounts' | 'categories'
> {
  const households: Household[] = [
    {
      ...createSyncMetadata({ id: BASE_IDS.household, updated_at: timestamp, created_by: BASE_IDS.memberOwner }),
      name: 'Our Family Finance',
      currency_code: 'INR',
      currency_symbol: '₹',
      workspace_type: 'household',
      icon: WORKSPACE_ICONS.household,
      status: 'active',
      archived_at: null,
    },
  ];

  // M1: a fresh household starts with exactly one member — the owner
  // (primary user). Additional members are added in onboarding/Settings;
  // there is no fixed second/'spouse' member (decision D-4).
  const household_members: HouseholdMember[] = [
    {
      ...createSyncMetadata({
        id: BASE_IDS.memberOwner,
        updated_at: timestamp,
        created_by: BASE_IDS.memberOwner,
      }),
      display_name: 'Me',
      member_label: '',
      person_id: BASE_IDS.memberOwner,
      is_placeholder: 0,
      role: 'owner',
      status: 'active',
      color: '#96600F',
      joined_at: timestamp,
      auth_user_id: null,
      submits_to_member_id: null,
    },
  ];

  const accounts: Account[] = [];

  const cat = (
    id: string,
    name: string,
    kind: 'income' | 'expense',
    parent_id: string | null,
    icon: string,
    color: string
  ): Category => ({
    ...createSyncMetadata({ id, updated_at: timestamp, created_by: BASE_IDS.memberOwner }),
    name,
    kind,
    parent_id,
    icon,
    color,
    is_sample: 0,
  });

  const categories: Category[] = [
    // Income
    cat(BASE_IDS.catIncome, 'Income', 'income', null, 'trending-up-outline', '#1F9D66'),
    cat(BASE_IDS.catSalary, 'Salary', 'income', BASE_IDS.catIncome, 'briefcase-outline', '#1F9D66'),
    cat(BASE_IDS.catBonus, 'Bonus & Side Income', 'income', BASE_IDS.catIncome, 'sparkles-outline', '#178A5B'),

    // Insurance
    cat(BASE_IDS.catInsurance, 'Insurance', 'expense', null, 'shield-checkmark-outline', '#7C5CD6'),
    cat(BASE_IDS.catInsTerm, 'Term Life', 'expense', BASE_IDS.catInsurance, 'shield-outline', '#7C5CD6'),
    cat(BASE_IDS.catInsMedical, 'Medical', 'expense', BASE_IDS.catInsurance, 'medkit-outline', '#6D4BC4'),
    cat(BASE_IDS.catInsVehicle, 'Vehicle', 'expense', BASE_IDS.catInsurance, 'car-outline', '#9678DC'),

    // Auto & Vehicle
    cat(BASE_IDS.catAuto, 'Auto & Vehicle', 'expense', null, 'car-sport-outline', '#C98A1B'),
    cat(BASE_IDS.catAutoService, 'Service', 'expense', BASE_IDS.catAuto, 'build-outline', '#C98A1B'),
    cat(BASE_IDS.catAutoFuel, 'Fuel', 'expense', BASE_IDS.catAuto, 'flame-outline', '#B87A12'),
    cat(BASE_IDS.catAutoTolls, 'Tolls', 'expense', BASE_IDS.catAuto, 'trail-sign-outline', '#D9A62E'),
    cat(BASE_IDS.catAutoRepairs, 'Repairs', 'expense', BASE_IDS.catAuto, 'construct-outline', '#A86A0E'),
    cat(BASE_IDS.catAutoPuc, 'PUC', 'expense', BASE_IDS.catAuto, 'document-text-outline', '#C9A227'),

    // Travel
    cat(BASE_IDS.catTravel, 'Travel', 'expense', null, 'airplane-outline', '#1B7F9E'),
    cat(BASE_IDS.catTravelFlights, 'Flights', 'expense', BASE_IDS.catTravel, 'airplane-outline', '#1B7F9E'),
    cat(BASE_IDS.catTravelTrains, 'Trains', 'expense', BASE_IDS.catTravel, 'train-outline', '#166E8A'),
    cat(BASE_IDS.catTravelHotels, 'Hotels', 'expense', BASE_IDS.catTravel, 'bed-outline', '#3E7CB1'),
    cat(BASE_IDS.catTravelLocal, 'Local', 'expense', BASE_IDS.catTravel, 'navigate-outline', '#1E8A8A'),
    cat(BASE_IDS.catTravelFood, 'Food', 'expense', BASE_IDS.catTravel, 'restaurant-outline', '#4A9BB5'),

    // Home & Living
    cat(BASE_IDS.catHome, 'Home & Living', 'expense', null, 'home-outline', '#D95D4E'),
    cat(BASE_IDS.catHomeRent, 'Rent & Maintenance', 'expense', BASE_IDS.catHome, 'home-outline', '#D95D4E'),
    cat(BASE_IDS.catHomeGroceries, 'Groceries', 'expense', BASE_IDS.catHome, 'cart-outline', '#C2432F'),
    cat(BASE_IDS.catHomeUtilities, 'Utilities', 'expense', BASE_IDS.catHome, 'flash-outline', '#DE7A6B'),

    // Healthcare
    cat(BASE_IDS.catHealthcare, 'Healthcare', 'expense', null, 'heart-outline', '#1E9E8A'),
    cat(BASE_IDS.catHealthConsult, 'Consultations', 'expense', BASE_IDS.catHealthcare, 'fitness-outline', '#1E9E8A'),
    cat(BASE_IDS.catHealthMeds, 'Medicines', 'expense', BASE_IDS.catHealthcare, 'bandage-outline', '#178A78'),

    // Food & Dining (Groceries remains under Home & Living — see BASE_IDS note)
    cat(BASE_IDS.catFood, 'Food & Dining', 'expense', null, 'restaurant-outline', '#D97706'),
    cat(BASE_IDS.catFoodDining, 'Dining Out', 'expense', BASE_IDS.catFood, 'restaurant-outline', '#D97706'),
    cat(BASE_IDS.catFoodDelivery, 'Food Delivery', 'expense', BASE_IDS.catFood, 'bicycle-outline', '#B45309'),

    // Everyday household (UI-3, F10)
    cat(BASE_IDS.catShopping, 'Shopping', 'expense', null, 'bag-handle-outline', '#C0267A'),
    cat(BASE_IDS.catEmi, 'EMI & Loans', 'expense', null, 'card-outline', '#8A5A2B'),
    cat(BASE_IDS.catInvestments, 'Investments', 'expense', null, 'trending-up-outline', '#0E7A5F'),
    cat(BASE_IDS.catInvSip, 'SIP / Mutual Funds', 'expense', BASE_IDS.catInvestments, 'stats-chart-outline', '#0E7A5F'),
    cat(BASE_IDS.catInvPpf, 'PPF / EPF', 'expense', BASE_IDS.catInvestments, 'lock-closed-outline', '#0B6350'),
    cat(BASE_IDS.catInvStocks, 'Stocks', 'expense', BASE_IDS.catInvestments, 'bar-chart-outline', '#12936F'),
    cat(BASE_IDS.catSubscriptions, 'Subscriptions', 'expense', null, 'repeat-outline', '#5B6ABF'),
    cat(BASE_IDS.catEducation, 'Education', 'expense', null, 'school-outline', '#2F6FBE'),
    cat(BASE_IDS.catDomesticHelp, 'Domestic Help', 'expense', null, 'hand-left-outline', '#A16207'),
    cat(BASE_IDS.catGifts, 'Gifts & Occasions', 'expense', null, 'gift-outline', '#B83280'),
    cat(BASE_IDS.catPersonalCare, 'Personal Care', 'expense', null, 'cut-outline', '#7C4DBD'),
    cat(BASE_IDS.catKids, 'Kids & Family', 'expense', null, 'people-outline', '#0F766E'),
  ];

  return { households, household_members, accounts, categories };
}


/**
 * Sample accounts (UI-4/D4): part of opt-in sample data only, flagged
 * is_sample = 1 so Clear Sample Data removes them too (closes F3 trap).
 * They are NOT in the base catalog — a fresh install starts with no accounts
 * until onboarding adds real ones or the user opts into sample data.
 */
export function buildSampleAccounts(
  timestamp: string = nowIsoUtc(),
  secondMemberId: MemberId = BASE_IDS.memberSecond,
  workspaceId: string = DEFAULT_HOUSEHOLD_ID,
  ownerId: MemberId = BASE_IDS.memberOwner
): Account[] {
  const meta = (id: string, created_by: MemberId) =>
    createSyncMetadata({
      id: deriveWorkspaceScopedId(workspaceId, id),
      household_id: workspaceId,
      updated_at: timestamp,
      created_by,
    });
  const sampleAccounts: Account[] = [
    {
      ...meta(BASE_IDS.accBank, ownerId),
      name: 'HDFC Salary Bank',
      type: 'bank',
      institution: 'HDFC Bank',
      opening_balance: 185000,
      last4: '4821',
      is_sample: 1,
    },
    {
      ...meta(BASE_IDS.accCard, ownerId),
      name: 'ICICI Coral Card',
      type: 'credit_card',
      institution: 'ICICI Bank',
      opening_balance: 0,
      last4: '9042',
      is_sample: 1,
    },
    {
      ...meta(BASE_IDS.accUpi, ownerId),
      name: 'GPay UPI',
      type: 'upi',
      institution: 'UPI',
      opening_balance: 12000,
      last4: null,
      is_sample: 1,
    },
    {
      ...meta(BASE_IDS.accCash, secondMemberId),
      name: 'Wallet Cash',
      type: 'cash',
      institution: null,
      opening_balance: 4500,
      last4: null,
      is_sample: 1,
    },
  ];
  return sampleAccounts;
}

/** Demo second member added with sample data when the household has none. */
export function buildSampleSecondMember(
  timestamp: string = nowIsoUtc(),
  workspaceId: string = DEFAULT_HOUSEHOLD_ID,
  ownerId: MemberId = BASE_IDS.memberOwner
): HouseholdMember {
  const id = deriveWorkspaceScopedId(workspaceId, BASE_IDS.memberSecond);
  return {
    ...createSyncMetadata({
      id,
      household_id: workspaceId,
      updated_at: timestamp,
      created_by: ownerId,
    }),
    display_name: 'Sample member',
    member_label: 'Sample',
    person_id: id,
    is_placeholder: 1,
    role: 'member',
    status: 'active',
    color: '#0F766E',
    joined_at: timestamp,
    auth_user_id: null,
    submits_to_member_id: null,
  };
}

/** Exact seed identity of each sample account, for safe reflagging (UI-4). */
export const SAMPLE_ACCOUNT_SPECS = [
  { id: BASE_IDS.accBank, name: 'HDFC Salary Bank', type: 'bank', institution: 'HDFC Bank', opening_balance: 185000, last4: '4821' },
  { id: BASE_IDS.accCard, name: 'ICICI Coral Card', type: 'credit_card', institution: 'ICICI Bank', opening_balance: 0, last4: '9042' },
  { id: BASE_IDS.accUpi, name: 'GPay UPI', type: 'upi', institution: 'UPI', opening_balance: 12000, last4: null },
  { id: BASE_IDS.accCash, name: 'Wallet Cash', type: 'cash', institution: null, opening_balance: 4500, last4: null },
] as const;

/**
 * Sample/demo rows. Entries formerly attributed to the fixed 'spouse' are
 * attributed to `secondMemberId` — an existing non-owner member when the
 * household has one, else the stable sample second member the repository
 * adds alongside the demo data.
 */
export function buildSampleData(
  referenceDate: Date = new Date(),
  secondMemberId: MemberId = BASE_IDS.memberSecond,
  workspaceId: string = DEFAULT_HOUSEHOLD_ID,
  ownerId: MemberId = BASE_IDS.memberOwner
): {
  accounts: Account[];
  transactions: Transaction[];
  recurring_renewals: RecurringRenewal[];
  attachments: Attachment[];
  category_budgets: CategoryBudget[];
  recurring_templates: RecurringTemplate[];
  savings_goals: SavingsGoal[];
  goal_contributions: GoalContribution[];
  wealth_items: WealthItem[];
  net_worth_snapshots: never[];
} {
  const ts = nowIsoUtc();

  const renMedicalId = '30000000-0000-4000-8000-000000000001';
  const renTermId = '30000000-0000-4000-8000-000000000002';
  const renCarServiceId = '30000000-0000-4000-8000-000000000003';
  const renVehicleInsId = '30000000-0000-4000-8000-000000000004';
  const renBroadbandId = '30000000-0000-4000-8000-000000000005';

  const recurring_renewals: RecurringRenewal[] = [
    {
      ...createSyncMetadata({ id: renCarServiceId, updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: renMedicalId, updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: renBroadbandId, updated_at: ts, created_by: secondMemberId }),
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
      ...createSyncMetadata({ id: renTermId, updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: renVehicleInsId, updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000001', updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000002', updated_at: ts, created_by: secondMemberId }),
      account_id: BASE_IDS.accBank,
      category_id: BASE_IDS.catSalary,
      type: 'income',
      amount: 88000,
      occurred_at: addDaysIsoDate(referenceDate, -22),
      title: 'Sample member monthly salary',
      notes: 'Household contribution credit.',
      trip_tag: null,
      renewal_id: null,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000003', updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: txCarInvoiceId, updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000005', updated_at: ts, created_by: secondMemberId }),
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
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000006', updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000007', updated_at: ts, created_by: secondMemberId }),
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
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000008', updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000009', updated_at: ts, created_by: secondMemberId }),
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
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000010', updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: '40000000-0000-4000-8000-000000000011', updated_at: ts, created_by: secondMemberId }),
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
        created_by: BASE_IDS.memberOwner,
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
      ...createSyncMetadata({ id: '50000000-0000-4000-8000-000000000001', updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      expiry_date: addDaysIsoDate(referenceDate, 27),
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '50000000-0000-4000-8000-000000000002', updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      ...createSyncMetadata({ id: '50000000-0000-4000-8000-000000000003', updated_at: ts, created_by: BASE_IDS.memberOwner }),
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
      expiry_date: addDaysIsoDate(referenceDate, 114),
      is_sample: 1,
    },
  ];

  // Sample budgets (#18): household Food & Dining + Home & Living, so the
  // Home budget strip and monthly review demo with real pace numbers.
  const category_budgets: CategoryBudget[] = [
    {
      ...createSyncMetadata({ id: '60000000-0000-4000-8000-000000000001', updated_at: ts, created_by: BASE_IDS.memberOwner }),
      category_id: BASE_IDS.catFood,
      member_id: null,
      monthly_amount: 12000,
      rollover: 0,
      is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '60000000-0000-4000-8000-000000000002', updated_at: ts, created_by: BASE_IDS.memberOwner }),
      category_id: BASE_IDS.catHome,
      member_id: null,
      monthly_amount: 45000,
      rollover: 1,
      is_sample: 1,
    },
  ];

  const recurring_templates: RecurringTemplate[] = [{
    ...createSyncMetadata({ id: '70000000-0000-4000-8000-000000000001', updated_at: ts, created_by: BASE_IDS.memberOwner }),
    account_id: BASE_IDS.accBank, category_id: BASE_IDS.catInvSip, type: 'expense', amount: 25000,
    title: 'Monthly SIP', notes: null, tags: ['investing'], frequency: 'monthly',
    next_due_date: addDaysIsoDate(referenceDate, 3), last_confirmed_at: null, is_sample: 1,
  }];
  // Sample goal + manual wealth (#22): household scope, manual values
  // with as-of dates so staleness labelling demos honestly.
  const goalId = '80000000-0000-4000-8000-000000000001';
  const savings_goals: SavingsGoal[] = [{
    ...createSyncMetadata({ id: goalId, updated_at: ts, created_by: BASE_IDS.memberOwner }),
    name: 'Emergency fund', icon: 'shield-checkmark-outline', target_amount: 300000,
    target_date: addDaysIsoDate(referenceDate, 180), member_id: null, status: 'active',
    started_at: addDaysIsoDate(referenceDate, -90), completed_at: null, notes: null, is_sample: 1,
  }];
  const goal_contributions: GoalContribution[] = [{
    ...createSyncMetadata({ id: '80000000-0000-4000-8000-000000000002', updated_at: ts, created_by: BASE_IDS.memberOwner }),
    goal_id: goalId, amount: 120000, occurred_at: addDaysIsoDate(referenceDate, -30),
    note: 'Sample contribution', transaction_id: null, is_sample: 1,
  }];
  const wealth_items: WealthItem[] = [
    {
      ...createSyncMetadata({ id: '80000000-0000-4000-8000-000000000003', updated_at: ts, created_by: BASE_IDS.memberOwner }),
      name: 'Bank fixed deposit', kind: 'asset', category: 'fd', member_id: null,
      value: 200000, as_of_date: addDaysIsoDate(referenceDate, -20), notes: null, is_sample: 1,
    },
    {
      ...createSyncMetadata({ id: '80000000-0000-4000-8000-000000000004', updated_at: ts, created_by: secondMemberId }),
      name: 'PPF account', kind: 'asset', category: 'ppf_epf', member_id: null,
      value: 150000, as_of_date: addDaysIsoDate(referenceDate, -100), notes: null, is_sample: 1,
    },
  ];
  const sample = {
    accounts: buildSampleAccounts(ts, secondMemberId, workspaceId, ownerId),
    transactions, recurring_renewals, attachments, category_budgets,
    recurring_templates, savings_goals, goal_contributions, wealth_items,
    net_worth_snapshots: [] as never[],
  };
  if (workspaceId === DEFAULT_HOUSEHOLD_ID && ownerId === BASE_IDS.memberOwner) {
    return sample;
  }
  // #35: sample data is workspace-scoped. Stable seed ids are re-derived
  // per workspace (no PK collisions, purge touches one workspace only),
  // references follow, and attribution moves to this workspace's members.
  const refFields = ['account_id', 'category_id', 'renewal_id', 'goal_id', 'linked_entity_id'];
  for (const rows of Object.values(sample)) {
    for (const row of rows as unknown as Record<string, unknown>[]) {
      row.household_id = workspaceId;
      if (row.created_by === BASE_IDS.memberOwner) row.created_by = ownerId;
      if (typeof row.id === 'string' && !sample.accounts.includes(row as unknown as Account)) {
        row.id = deriveWorkspaceScopedId(workspaceId, row.id);
      }
      for (const field of refFields) {
        if (typeof row[field] === 'string') {
          row[field] = deriveWorkspaceScopedId(workspaceId, row[field] as string);
        }
      }
    }
  }
  return sample;
}

/**
 * Category template for a new workspace (#35): copy only, same engine.
 * Household reuses the base catalog; group/company get plain starter
 * categories for flat/club and small-business spending. Ids are derived
 * per workspace so templates never collide with another workspace's rows.
 */
export function buildWorkspaceCategories(
  type: WorkspaceType,
  workspaceId: string,
  ownerId: MemberId,
  timestamp: string = nowIsoUtc()
): Category[] {
  if (type === 'household') {
    return buildBaseCatalog(timestamp).categories.map((c) => ({
      ...c,
      id: deriveWorkspaceScopedId(workspaceId, c.id),
      household_id: workspaceId,
      created_by: ownerId,
      parent_id: c.parent_id ? deriveWorkspaceScopedId(workspaceId, c.parent_id) : null,
      updated_at: timestamp,
    }));
  }
  const specs: Record<'group' | 'company', [string, string, 'income' | 'expense', string | null, string, string][]> =
    {
      group: [
        ['income', 'Income', 'income', null, 'trending-up-outline', '#1F9D66'],
        ['contributions', 'Contributions', 'income', 'income', 'people-outline', '#1F9D66'],
        ['other-income', 'Other Income', 'income', 'income', 'sparkles-outline', '#178A5B'],
        ['rent', 'Rent & Maintenance', 'expense', null, 'home-outline', '#D95D4E'],
        ['groceries', 'Groceries', 'expense', null, 'cart-outline', '#C2432F'],
        ['utilities', 'Utilities', 'expense', null, 'flash-outline', '#DE7A6B'],
        ['food', 'Food & Dining', 'expense', null, 'restaurant-outline', '#D97706'],
        ['travel', 'Travel', 'expense', null, 'airplane-outline', '#1B7F9E'],
        ['shopping', 'Shopping', 'expense', null, 'bag-handle-outline', '#C0267A'],
        ['subscriptions', 'Subscriptions', 'expense', null, 'repeat-outline', '#5B6ABF'],
        ['gifts', 'Gifts & Occasions', 'expense', null, 'gift-outline', '#B83280'],
        ['other', 'Other Shared Costs', 'expense', null, 'pricetag-outline', '#C98A1B'],
      ],
      company: [
        ['income', 'Income', 'income', null, 'trending-up-outline', '#1F9D66'],
        ['client-payments', 'Client Payments', 'income', 'income', 'briefcase-outline', '#1F9D66'],
        ['other-income', 'Other Income', 'income', 'income', 'sparkles-outline', '#178A5B'],
        ['office-rent', 'Office Rent', 'expense', null, 'business-outline', '#D95D4E'],
        ['software', 'Software & Tools', 'expense', null, 'laptop-outline', '#5B6ABF'],
        ['travel', 'Travel', 'expense', null, 'airplane-outline', '#1B7F9E'],
        ['food', 'Food & Meetings', 'expense', null, 'restaurant-outline', '#D97706'],
        ['professional', 'Professional Fees', 'expense', null, 'document-text-outline', '#7C5CD6'],
        ['marketing', 'Marketing', 'expense', null, 'megaphone-outline', '#C0267A'],
        ['equipment', 'Equipment', 'expense', null, 'construct-outline', '#C98A1B'],
        ['utilities', 'Utilities', 'expense', null, 'flash-outline', '#DE7A6B'],
        ['people', 'Salaries & Contractors', 'expense', null, 'people-outline', '#0F766E'],
        ['taxes', 'Taxes & Fees', 'expense', null, 'receipt-outline', '#8A5A2B'],
        ['other', 'Other Expenses', 'expense', null, 'pricetag-outline', '#96600F'],
      ],
    };
  const idFor = (slug: string) =>
    deriveWorkspaceScopedId(workspaceId, `category:${type}:${slug}`);
  return specs[type].map(([slug, name, kind, parent, icon, color]) => ({
    ...createSyncMetadata({
      id: idFor(slug),
      household_id: workspaceId,
      updated_at: timestamp,
      created_by: ownerId,
    }),
    name,
    kind,
    parent_id: parent ? idFor(parent) : null,
    icon,
    color,
    is_sample: 0 as const,
  }));
}

/**
 * Merges the base category catalog into an existing install's categories:
 * missing base categories are added, existing rows (incl. user edits and
 * soft deletes) are kept untouched. Idempotent — re-running adds nothing,
 * so UI-3 categories reach existing installs without duplication.
 */
export function mergeBaseCategories(
  existing: Category[],
  base: Category[] = buildBaseCatalog().categories
): Category[] {
  const known = new Set(existing.map((c) => c.id));
  const missing = base.filter((c) => !known.has(c.id));
  return missing.length === 0 ? existing : [...existing, ...missing];
}
