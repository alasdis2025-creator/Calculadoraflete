-- Usuario borrado: no entra más ni figura en la lista. La fila queda para que viajes, pagos y auditoría sigan diciendo quién fue.
alter table users add column deleted_at timestamptz;
