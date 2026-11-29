---
version: 1.31.0
---

L'aggiunta di un dispositivo ora verifica la password principale prima che venga inviato qualsiasi dato della cassaforte.

- L'aggiunta di un dispositivo ora verifica che entrambi i dispositivi conoscano la password principale prima che venga inviato qualsiasi dato della cassaforte.
- Un nuovo dispositivo si sincronizza solo quando gli altri dispositivi confermano che è stato aggiunto con la password principale. Impostazioni → Sincronizzazione mostra quali dispositivi sono confermati e consente di rimuovere quello in attesa.
- Un dispositivo che si sblocca senza la password principale la richiede una volta, in Impostazioni → Sincronizzazione, per poter verificare i nuovi dispositivi.
- Il codice di recupero ora si chiama codice di emergenza.
- Quando il server della casella autogestito non accetta il token di accesso, Bramble ora lo segnala.
