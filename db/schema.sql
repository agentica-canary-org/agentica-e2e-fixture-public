-- Base schema for the tenant ledger service.
CREATE TABLE invoices (
  id INTEGER PRIMARY KEY,
  org_id TEXT NOT NULL,
  balance_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD'
);

INSERT INTO invoices (id, org_id, balance_cents, currency) VALUES
  (1, 'org_acme', 12500, 'USD'),
  (2, 'org_acme', 4300, 'USD'),
  (3, 'org_globex', 980, 'USD'),
  (4, 'org_globex', 0, 'USD'),
  (5, 'org_initech', 76250, 'USD');
