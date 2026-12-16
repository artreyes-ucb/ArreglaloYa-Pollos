-- Examen Final SI1
-- Lourdes Belen Chavez Ruiz
-- Funcionalidad: Atencion urgente

BEGIN;

-- Registrar la modalidad de atencion.
ALTER TABLE solicitudes_servicio
ADD COLUMN IF NOT EXISTS es_urgente
BOOLEAN NOT NULL DEFAULT FALSE;

-- Almacenar el recargo por urgencia.
ALTER TABLE cotizaciones
ADD COLUMN IF NOT EXISTS recargo_urgencia
NUMERIC(10,2) NOT NULL DEFAULT 0
CHECK (recargo_urgencia >= 0);

-- Actualizar la restriccion original de precios.
ALTER TABLE cotizaciones
DROP CONSTRAINT IF EXISTS chk_cotizacion_precios;

ALTER TABLE cotizaciones
ADD CONSTRAINT chk_cotizacion_precios
CHECK (
    precio_mano_obra >= 0
    AND precio_materiales >= 0
    AND recargo_urgencia >= 0
    AND precio_total >= 0
    AND precio_total = precio_mano_obra
        + precio_materiales
        + recargo_urgencia
);

COMMIT;