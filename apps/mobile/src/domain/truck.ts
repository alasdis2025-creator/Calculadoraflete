interface Known { id: string; plate: string; model?: string | null }

/** Cómo se lo nombra: la descripción que le puso la oficina; sin ella, la chapa. */
export const truckTitle = (t: { plate: string; model?: string | null; truckName?: string | null }): string => t.truckName?.trim() || t.model?.trim() || t.plate;
/** Un viaje guardado solo tiene la chapa: el nombre sale de los camiones conocidos por el teléfono. */
export const nameById = (trucks: readonly Known[] | undefined, id: string, plate: string): string => truckTitle(trucks?.find((k) => k.id === id) ?? { plate });
/** Los que todavía no la tienen se guardan como SINCHAPA más un número. */
export const plateText = (p: string): string => (/^SINCHAPA\d+$/.test(p) ? 'Sin chapa' : p);
/** Lo que va debajo del nombre, sin repetirlo. */
export const truckNote = (t: { plate: string; brand?: string | null; model?: string | null }): string => [truckTitle(t) === t.plate ? null : plateText(t.plate), t.brand].filter(Boolean).join(' · ');

export interface Choice extends Known { brand?: string | null; vehicleType?: string; size?: string; mine?: boolean; inUse?: boolean }
/** El dibujo que le toca. Un servidor anterior no manda el tamaño: sale del tipo. */
export const sizeOf = (t: { size?: string; vehicleType?: string } | undefined): 'CHICO' | 'GRANDE' | 'ABIERTO' => (t?.size === 'CHICO' || t?.size === 'ABIERTO' || t?.size === 'GRANDE' ? t.size : /^(CAMIONETA|FURGON|CAMION_LIVIANO)$/.test(t?.vehicleType ?? '') ? 'CHICO' : 'GRANDE');
/** El que viene elegido: el único que hay, o el que le asignó la oficina. Si no, lo elige la persona. */
export const suggested = (trucks: readonly Choice[]): string | null => (trucks.length === 1 ? trucks[0]!.id : trucks.find((k) => k.mine && !k.inUse)?.id ?? null);
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const findTrucks = <K extends Choice>(trucks: readonly K[], find: string): K[] => { const words = plain(find).split(/\s+/).filter(Boolean); return trucks.filter((k) => { const all = plain([k.model, k.brand, plateText(k.plate)].filter(Boolean).join(' ')); return words.every((w) => all.includes(w)); }); };
