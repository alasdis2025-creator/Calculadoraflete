-- Tarifa por km o precio fijo por viaje: exactamente uno de los dos.
alter table tariffs alter column price_per_km drop not null;
alter table tariffs add column fixed_minor bigint check (fixed_minor > 0);
alter table tariffs add constraint tariff_one_price check ((price_per_km is null) <> (fixed_minor is null));

-- La línea guarda la forma de cobro con la que se calculó. A precio fijo, los km pueden no estar reconocidos.
alter table settlement_items alter column price_per_km drop not null;
alter table settlement_items alter column recognized_m drop not null;
alter table settlement_items add column fixed_minor bigint;
alter table settlement_items add constraint item_one_price check ((price_per_km is null) <> (fixed_minor is null));
alter table settlement_items add constraint item_km check (price_per_km is null or recognized_m is not null);
alter table settlement_items add constraint item_fixed_base check (fixed_minor is null or base_minor = fixed_minor);

-- Viaje cerrado desde la oficina porque el teléfono no pudo hacerlo.
alter table trips add column closed_by uuid references users(id);
alter table trips add column close_reason text;
alter table trips add constraint close_needs_reason check (closed_by is null or length(trim(close_reason)) >= 10);
