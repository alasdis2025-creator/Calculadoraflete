-- Destino marcado en el mapa o elegido en el buscador, sin ser un lugar de ALAS.
alter table trips add column destination_lat double precision, add column destination_lon double precision;
