-- Tercer modelo del mapa: camión de carrocería abierta. No interviene en las tarifas.
alter table trucks drop constraint trucks_size_check;
alter table trucks add constraint trucks_size_check check (size in ('CHICO','GRANDE','ABIERTO'));
