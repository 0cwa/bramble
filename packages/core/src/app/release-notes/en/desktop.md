---
version: 0.24.0
---

Adding a device now checks your master password before any of your vault is sent, and Bramble no longer makes Windows stutter.

- On Windows, Bramble no longer makes the whole screen stutter while it runs, and Quick Access opens at the right size.
- Adding a device now checks that both devices know your master password before any of your vault is sent.
- A new device syncs only once your other devices confirm it was added with your master password. Settings → Sync shows which devices are confirmed, and you can remove one that's waiting.
- A device that unlocks without your master password asks for it once, in Settings → Sync, so it can check new devices.
- The recovery code is now called the emergency code.
- When your own mailbox server doesn't accept the access token, Bramble now says so.
