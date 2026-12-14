-- Fecha o acesso público a billing_usage_charges.
-- O servidor usa a service role, que continua podendo ler e gravar.

ALTER TABLE billing_usage_charges ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE billing_usage_charges FROM anon, authenticated;
