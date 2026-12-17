-- Trocar ou redefinir a senha encerra as outras sessões do usuário: o número vai
-- dentro do login (token) e, quando aumenta, os logins anteriores deixam de valer.
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;
