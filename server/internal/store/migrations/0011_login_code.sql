-- 0011_login_code: how many wrong codes were typed for a sign-in link opened away from the phone that asked (decision
-- I-78). The code itself is not kept: it is worked out from the secret, the device and the address (auth.codeFor).
ALTER TABLE logins ADD COLUMN code_tries INTEGER NOT NULL DEFAULT 0;
