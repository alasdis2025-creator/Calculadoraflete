-- Qué teléfono tomó cada punto. Dos en el mismo viaje no se suman: con relojes corridos unos segundos, el camión parecía ir y volver.
alter table trips add column phones text[] not null default '{}';
alter table gps_points add column phone smallint;
-- El recálculo atiende primero al que hace más que espera.
alter table trips add column processed_at timestamptz;
-- Ninguna consulta lo usa y ocupaba casi la quinta parte de cada punto.
drop index if exists gps_points_truck_id_device_time_idx;
