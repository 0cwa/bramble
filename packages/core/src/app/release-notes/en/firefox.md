---
version: 1.42.0
---

Adding a device now checks your master password before any of your vault is sent.

- Adding a device now checks that both devices know your master password before any of your vault is sent.
- A new device syncs only once your other devices confirm it was added with your master password. Settings → Sync shows which devices are confirmed, and you can remove one that's waiting.
- A device that unlocks without your master password asks for it once, in Settings → Sync, so it can check new devices.
- The recovery code is now called the emergency code.
- When your own mailbox server doesn't accept the access token, Bramble now says so.
