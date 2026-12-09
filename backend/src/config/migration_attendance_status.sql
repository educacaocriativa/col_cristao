-- O status da chamada aceita 'justificada' (11 letras), mas a coluna foi criada
-- com VARCHAR(10): toda chamada com aluno justificado falhava ao salvar.
-- Só amplia a coluna; não altera nenhum dado. Pode rodar mais de uma vez.
ALTER TABLE attendance_records ALTER COLUMN status TYPE VARCHAR(20);
