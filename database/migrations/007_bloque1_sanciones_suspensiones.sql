-- Bloque 1: registro auditable de sanciones y suspensiones.
CREATE TABLE IF NOT EXISTS sanciones_usuarios (
  id_sancion UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  id_usuario_afectado UUID NOT NULL REFERENCES usuarios(id_usuario) ON DELETE RESTRICT,
  id_admin_responsable UUID NOT NULL REFERENCES usuarios(id_usuario) ON DELETE RESTRICT,
  tipo VARCHAR(30) NOT NULL CHECK (tipo IN ('AMONESTACION', 'SUSPENSION_TEMPORAL', 'SUSPENSION_DEFINITIVA')),
  motivo TEXT NOT NULL,
  fecha_inicio TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_fin TIMESTAMP,
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVA' CHECK (estado IN ('ACTIVA', 'CUMPLIDA', 'ANULADA')),
  CHECK (fecha_fin IS NULL OR fecha_fin > fecha_inicio)
);

CREATE INDEX IF NOT EXISTS idx_sanciones_usuarios_afectado
  ON sanciones_usuarios (id_usuario_afectado, fecha_inicio DESC);
