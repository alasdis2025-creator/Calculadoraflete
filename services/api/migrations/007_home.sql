-- La casa central de ALAS: un tipo de lugar propio, con su dibujo en el mapa.
alter table places drop constraint places_kind_check;
alter table places add constraint places_kind_check check (kind in ('CENTRAL','DEPOSITO','SUCURSAL','CLIENTE','CARGA','DESCARGA','POI'));
