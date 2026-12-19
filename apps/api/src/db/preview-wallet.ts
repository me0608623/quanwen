export const PREVIEW_WALLET_DDL = `
  CREATE TYPE transaction_type AS ENUM (
    'deposit','reward_out','reward_in','platform_fee',
    'withdraw_request','withdraw_complete','refund',
    'points_in','points_spend','coin_spend','admin_adjustment'
  );
  CREATE TYPE transaction_status AS ENUM (
    'pending','processing','success','failed','cancelled'
  );

  CREATE TABLE wallets (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID        NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    cash_balance   INTEGER     NOT NULL DEFAULT 0 CHECK (cash_balance >= 0),
    locked_cash    INTEGER     NOT NULL DEFAULT 0 CHECK (locked_cash >= 0),
    points_balance INTEGER     NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
    version        INTEGER     NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE transactions (
    id                  UUID               PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID               NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type                transaction_type   NOT NULL,
    amount              INTEGER            NOT NULL CHECK (amount > 0),
    status              transaction_status NOT NULL DEFAULT 'pending',
    external_provider   VARCHAR(50),
    external_ref        VARCHAR(200),
    related_survey_id   UUID               REFERENCES surveys(id),
    related_response_id UUID               REFERENCES survey_responses(id),
    note                TEXT,
    metadata            JSONB,
    created_at          TIMESTAMPTZ        NOT NULL DEFAULT NOW(),
    completed_at        TIMESTAMPTZ,
    approved_by         UUID               REFERENCES users(id) ON DELETE SET NULL,
    action_at           TIMESTAMPTZ,
    action_ip           TEXT,
    UNIQUE (external_provider, external_ref)
  );
  CREATE UNIQUE INDEX transactions_related_response_type_unique
    ON transactions (related_response_id, type)
    WHERE related_response_id IS NOT NULL;

  CREATE TABLE journal_entries (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID        NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    account_name   VARCHAR(100) NOT NULL,
    debit_amount   INTEGER     NOT NULL DEFAULT 0,
    credit_amount  INTEGER     NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
`;
