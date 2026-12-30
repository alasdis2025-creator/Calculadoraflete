-- Los km pasan a reconocerse por GPS: lo que esperaba revisión se vuelve a medir. Lo aprobado, lo pagado y lo ajustado a mano no se toca.
update trips set dirty = true where status = 'EN_REVISION' and recognized_source is distinct from 'AJUSTE';
