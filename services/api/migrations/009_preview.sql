-- Vista previa: un administrador mira el sistema como otra cuenta. Es de solo lectura y no cuenta como entrada de esa persona.
alter table sessions add column preview_by uuid references users(id);
create index on sessions(preview_by) where preview_by is not null;
