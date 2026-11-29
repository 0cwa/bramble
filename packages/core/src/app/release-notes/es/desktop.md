---
version: 0.24.0
---

Al añadir un dispositivo, ahora se comprueba su contraseña maestra antes de enviar ningún dato de su bóveda, y Bramble ya no hace que Windows vaya a tirones.

- En Windows, Bramble ya no hace que toda la pantalla vaya a tirones mientras se ejecuta, y Acceso rápido se abre con el tamaño correcto.
- Al añadir un dispositivo, ahora se comprueba que ambos conocen su contraseña maestra antes de enviar ningún dato de su bóveda.
- Un dispositivo nuevo solo se sincroniza cuando sus otros dispositivos confirman que se añadió con su contraseña maestra. Configuración → Sincronización muestra qué dispositivos están confirmados y le permite eliminar uno que está en espera.
- Un dispositivo que se desbloquea sin su contraseña maestra la pide una vez, en Configuración → Sincronización, para poder comprobar los dispositivos nuevos.
- El código de recuperación ahora se llama código de emergencia.
- Cuando su propio servidor de buzón no acepta el token de acceso, Bramble ahora lo indica.
