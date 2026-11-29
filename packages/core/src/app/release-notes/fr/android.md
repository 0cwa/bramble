---
version: 0.36.0
---

L’ajout d’un appareil vérifie désormais votre mot de passe maître avant l’envoi de toute donnée de votre coffre.

- L’ajout d’un appareil vérifie désormais que les deux appareils connaissent votre mot de passe maître avant l’envoi de toute donnée de votre coffre.
- Un nouvel appareil ne se synchronise qu’une fois que vos autres appareils ont confirmé qu’il a été ajouté avec votre mot de passe maître. Paramètres → Synchronisation indique quels appareils sont confirmés, et vous pouvez supprimer un appareil en attente.
- Un appareil qui se déverrouille sans votre mot de passe maître le demande une fois, dans Paramètres → Synchronisation, afin de pouvoir vérifier les nouveaux appareils.
- Le code de récupération s’appelle désormais le code d’urgence.
- Lorsque votre propre serveur de boîte aux lettres n’accepte pas le jeton d’accès, Bramble l’indique désormais.
