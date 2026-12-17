export type KycStatus =
  | "not_started"
  | "in_progress"
  | "pending_review"
  | "action_required"
  | "approved"
  | "rejected"
  | "re_verification_required";

export type WalletCategory =
  | "Savings"
  | "Emergency"
  | "Rent"
  | "Bills"
  | "Education"
  | "Travel"
  | "Vacation"
  | "Investment"
  | "Other";

export type BeneficiaryCategory =
  | "Family"
  | "Personal"
  | "Rent"
  | "Utilities"
  | "Education"
  | "Bills"
  | "Food & Drinks"
  | "Family Support"
  | "Other";

export type DestinationType = "wallet" | "beneficiary";
export type AllocationMethod = "fixed" | "percentage";
export type SplitRuleStatus = "draft" | "active" | "paused";
export type TransactionStatus = "pending" | "success" | "failed" | "retrying" | "reversed";
export type TransactionType =
  | "salary_received"
  | "wallet_allocation"
  | "beneficiary_transfer"
  | "wallet_to_salary"
  | "fee"
  | "refund_reversal";

export interface UserOut {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  email_verified: boolean;
  country: string | null;
  phone_number: string | null;
  kyc_status: KycStatus;
  employer_name: string | null;
  monthly_salary_minor: number | null;
  expected_salary_day: number | null;
  default_currency: string;
  has_password: boolean;
  created_at: string;
}

export interface AdminOut {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone_number: string | null;
  role_label: string;
  password_updated_at: string | null;
  created_at: string;
}

export interface AuthTokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  user: UserOut | null;
  admin: AdminOut | null;
}

export interface SalaryAccountSummary {
  id?: string;
  provider_name?: string;
  status: string;
  account_number: string | null;
  masked_account_number?: string | null;
  account_name: string | null;
  bank_name: string | null;
  bank_code: string | null;
  currency: string;
}

export interface KycStatusOut {
  kyc_status: KycStatus;
  region: "nigeria" | "international" | null;
  profile_basics_done: boolean;
  identity_done: boolean;
  liveness_done: boolean;
  id_type: string | null;
  masked_id_number: string | null;
  liveness_status: KycStatus | null;
  failure_reason: string | null;
  next_step: string;
  submitted_at: string | null;
  verified_at: string | null;
  salary_account: SalaryAccountSummary | null;
}

export interface LinkedRuleSummary {
  id: string;
  name: string;
  allocation_method: AllocationMethod;
  allocation_value: number;
  priority: number;
  status: SplitRuleStatus;
  updated_at: string;
}

export interface WalletOut {
  id: string;
  name: string;
  category: WalletCategory;
  currency: string;
  target_amount_minor: number | null;
  accent_color: string;
  description: string | null;
  available_balance_minor: number;
  total_allocated_minor: number;
  total_moved_back_minor: number;
  progress_percent: number | null;
  linked_rule: LinkedRuleSummary | null;
  created_at: string;
}

export interface BeneficiaryOut {
  id: string;
  name: string;
  category: BeneficiaryCategory;
  bank_code: string;
  bank_name: string;
  masked_account_number: string;
  account_name: string;
  narration: string | null;
  total_allocated_minor: number;
  linked_rule: LinkedRuleSummary | null;
  created_at: string;
}

export interface BankInfo {
  code: string;
  name: string;
  logo_url: string | null;
}

export interface SplitRuleOut {
  id: string;
  name: string;
  destination_type: DestinationType;
  destination_id: string;
  destination_label: string;
  allocation_method: AllocationMethod;
  allocation_value: number;
  priority: number;
  status: SplitRuleStatus;
  allocated_this_month_minor: number;
  created_at: string;
  updated_at: string;
}

export interface SplitPreviewItemOut {
  rule_id: string | null;
  rule_name: string;
  destination_type: DestinationType;
  destination_label: string;
  priority: number;
  allocation_method: AllocationMethod;
  allocation_value: number;
  requested_amount_minor: number;
  allocated_amount_minor: number;
  available_before_minor: number;
  status: string;
  skip_reason: string | null;
}

export interface SplitPreviewOut {
  currency: string;
  available_salary_minor: number;
  total_wallets_minor: number;
  total_beneficiaries_minor: number;
  remaining_after_minor: number;
  items: SplitPreviewItemOut[];
}

export interface SplitExecutionOut {
  id: string;
  reference: string;
  source_payment_ref: string;
  trigger_type: "automatic" | "manual" | "admin_test";
  currency: string;
  salary_amount_minor: number;
  total_allocated_wallets_minor: number;
  total_transferred_beneficiaries_minor: number;
  remaining_salary_minor: number;
  status: "pending" | "successful" | "partially_completed" | "failed";
  created_at: string;
  completed_at: string | null;
  items: SplitPreviewItemOut[];
}

export interface TransactionOut {
  id: string;
  reference: string;
  tx_type: TransactionType;
  status: TransactionStatus;
  currency: string;
  amount_minor: number;
  fee_minor: number;
  source_label: string;
  destination_label: string;
  category_label: string;
  provider_reference: string | null;
  split_execution_id: string | null;
  split_rule_id: string | null;
  failure_reason: string | null;
  created_at: string;
}

export interface NotificationOut {
  id: string;
  event_type: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
}

export interface NotificationPrefsOut {
  email_enabled: boolean;
  push_enabled: boolean;
  sms_enabled: boolean;
  salary_alerts: boolean;
  split_summaries: boolean;
  failure_alerts: boolean;
}

export interface DashboardOut {
  currency: string;
  salary_account_balance_minor: number;
  split_allocation_minor: number;
  active_split_rules_count: number;
  allocation_percent_of_salary: number;
  total_in_wallets_minor: number;
  active_wallets_count: number;
  target_wallets_count: number;
  expected_next_split_date: string | null;
  funds_available_for_split: boolean;
  salary_received_this_month_minor: number;
  salary_remaining_minor: number;
  wallets_allocated_minor: number;
  beneficiaries_allocated_minor: number;
  onboarding_progress_percent: number;
  kyc_status: KycStatus;
  salary_account: SalaryAccountSummary | null;
  wallets: WalletOut[];
  recent_transactions: TransactionOut[];
  recent_notifications: NotificationOut[];
}

export interface AdminUserSummaryOut {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  country: string | null;
  kyc_status: KycStatus;
  salary_account_number_masked: string | null;
  salary_bank_name: string | null;
  salary_account_active: boolean;
  eligible_for_pay_in: boolean;
  total_salary_paid_minor: number;
  expected_salary_day: number | null;
  monthly_salary_minor: number | null;
  created_at: string;
}

export interface AdminOverviewOut {
  total_users: number;
  verified_users: number;
  unverified_users: number;
  pending_verification_users: number;
  total_salary_paid_minor: number;
  recent_users: AdminUserSummaryOut[];
  recent_salary_payments: TransactionOut[];
}

export interface AdminUserDetailOut {
  summary: AdminUserSummaryOut;
  profile: {
    id: string;
    first_name: string;
    last_name: string;
    email: string;
    email_verified: boolean;
    country: string | null;
    masked_phone_number: string | null;
    employer_name: string | null;
    monthly_salary_minor: number | null;
    expected_salary_day: number | null;
    kyc_status: KycStatus;
  };
  kyc_verifications: Array<{
    id: string;
    region: string;
    provider_name: string;
    id_type: string;
    masked_id_number: string;
    liveness_status: string;
    status: KycStatus;
    failure_reason: string | null;
    submitted_at: string;
    verified_at: string | null;
  }>;
  salary_account: {
    account_number_masked: string | null;
    account_name: string | null;
    bank_name: string | null;
    currency: string;
    status: string;
  } | null;
  wallets: WalletOut[];
  beneficiaries: BeneficiaryOut[];
  split_rules: SplitRuleOut[];
  transactions: TransactionOut[];
  executions: SplitExecutionOut[];
}

export type AdminPayInStatus = "awaiting_payment" | "confirmed" | "expired" | "cancelled";

/** Admin test salary pay-in (FR-32): sent through the provider's sandbox bank simulator. */
export interface AdminPayInOut {
  id: string;
  user_id: string;
  admin_id: string;
  status: AdminPayInStatus;
  currency: string;
  expected_amount_minor: number;
  received_amount_minor: number | null;
  provider_payment_reference: string | null;
  created_at: string;
  expires_at: string;
  confirmed_at: string | null;
  salary_account: {
    account_number: string;
    account_name: string | null;
    bank_name: string | null;
    bank_code: string | null;
  } | null;
  simulator_url: string | null;
  split_execution: SplitExecutionOut | null;
}
