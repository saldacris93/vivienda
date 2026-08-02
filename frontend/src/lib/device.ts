// Identificador estable del dispositivo (auditoría de origen de los datos).
const CLAVE = 'vivienda_device_id';

export function getDeviceId(): string {
  let id = localStorage.getItem(CLAVE);
  if (!id) {
    id = `dev-${crypto.randomUUID().slice(0, 8)}`;
    localStorage.setItem(CLAVE, id);
  }
  return id;
}
