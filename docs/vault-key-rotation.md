# Rotating a vault's key, and pairing again

Status: built (2026-12-02). Settings → Security → Rotate secret, behind the `rotateVaultSecret`
flag until it ships. Handing the new key to the other devices over sync is not built; see
[group-key-rotation.md](group-key-rotation.md).

## What it is for

Someone loses a device, or thinks a copy of the vault got out. Removing the device from sync stops
it syncing, but it keeps the vault key ([p2p-sync.md](p2p-sync.md), "Revoke is not a remote
wipe"). Rotating gives the vault a new key, so nothing saved from then on opens with the old one:
not on the lost device, and not in any copy made before. What the lost device already holds stays
readable to whoever holds it and knows the password; [remote-erase.md](remote-erase.md) is the
design for that.

## On the device that rotates

`useVault.rotateSecret`, in one verified write, rolled back and locked if anything fails after
the key changes:

- **Every entry and sibling version is sealed again** under the new key, with its stamps and
  history unchanged.
- **Every attachment's key is wrapped again.** The old key is opened from the old password slot by
  the full-backup path (`openVaultBackup`), which wraps file keys under the key loaded now. Each
  file's sealed bytes and name stay as they are, so the blob store, blob sync and backups are
  untouched. Every attachment that opened before must open after (`describe`), or the rotation
  rolls back. One that already wouldn't open is carried as it was.
- **A new emergency code** replaces the old one, shown once.
- **Security-key slots are dropped** and **biometric unlock is turned off**: both hold the old key,
  and wrapping the new one needs a tap or a prompt per key.
- **The vault leaves its sync group.** The lost device is in it. The group is taken out of storage
  *before* the key changes (`holdGroup`), because loading a key restarts every host's sync with
  whatever group is stored, and the new key's payload (synced settings in it, such as the alias
  provider's API key and the mailbox account) must never reach the old group. It is put back only
  if the rotation fails.
- **The group left is remembered** in the vault, as the synced setting `vault.formerGroups`: a
  fingerprint per group (`sync/former-groups.ts`, the first 16 bytes of SHA-256 over a label and
  the group key). Pairing codes from this vault, or from any device paired with it since, list
  them (`was`), which is how a device left behind recognises its own vault.

## What the devices left behind see

Nothing passes between them and the rotated device any more, in either direction: no entries,
deletions, settings or files, through P2P or the mailbox. A new group key is a new relay room and
a new mailbox id. Among themselves nothing changes: they keep syncing with each other, the lost
device included if it is on, until each pairs again. Their Sync panel still shows the group they
are in.

Before this, found by `e2e/sync/rotate-secret.spec.ts` on 2026-12-02, rotation kept the group:

- Every device showed "Synced · N devices" and "Last synced now" while each side refused the
  other's entries as undecryptable. An entry added on either side never reached the other, and
  nothing said so.
- Deletions, settings and file records were not checked and still crossed both ways. An attachment
  added on a cut-off device arrived on the rotated one unopenable.
- The lost device kept receiving the rotated device's synced settings.
- Pairing a cut-off device again from the vault picker was refused ("already in that sync group").
  The advised Disconnect and join made a second vault and left the device's unsynced changes in the
  first, which then read "This device only".

## Pairing again

Settings → Sync → **Pair again** on a device left behind, with a code from Add a device on a device
that has the new key. `useVault.pairAgain`:

1. **Same vault or nothing.** The code's `was` has to name this vault's group, or a group this
   vault itself left. Otherwise it is refused before anything changes: a code from another vault
   would merge two vaults.
2. **Its own state is read first**, while its own key is loaded: entries in plaintext with their
   stamps, siblings, the file manifest. Once the group's vault arrives, the sync host may hold the
   group's key instead.
3. **The old group is held out of storage** (as in rotation) and the join handshake runs: the
   emoji are compared and approved on the other device, as for any pairing.
4. **One verified write**: the group's key is loaded from the arrived vault's password slot; this
   vault's own payload is sealed again under it and its file keys wrapped again; the two payloads
   are merged by the sync merge; the result goes into the arrived vault's slots (this device's new
   password slot and the group's emergency code).
5. **Then it takes its place** in the group and starts syncing there.

The merge is exactly a sync's: what either side changed since they parted is kept, concurrent edits
to one entry stay as versions to choose from, and deletions are deletions. The vault stays the same
vault on the device, so everything kept per vault there (backups, the desktop link, autofill) stays
too.

A failure before the write returns the old group and device id and restarts sync, or locks if the
group's key may already be loaded. A failure after it restores the file and locks.

Joining from the vault picker with such a code is refused with the name of the vault to open
instead, since a new vault would strand this one's changes.

A browser linked to the desktop app pairs again over the link, since a vault never travels between
the two over the relay ([desktop-link-onboarding.md](desktop-link-onboarding.md)): in its Desktop
app settings, Disconnect, then Link. Once the emoji match, the link flow sees that the app's invite
replaces this vault's group and asks only for the master password ("Pair again", the link's `again`
outcome), then pairs the open vault again in place. The desktop's own rotation screen says so.

## Costs

- Every other device pairs again by hand, one at a time, and keeps syncing with the others in the
  old group until it does, the lost device included.
- The password typed to pair again has to be both this device's and the group's.
- Security keys and biometric unlock are set up again on each device.
- Attachments keep their own keys, so a lost device keeps opening the attachments it already held,
  as it keeps every entry from before. Nothing it lacks reaches it.
- Two devices rotating separately each leave the group. They can pair again with each other only
  through a group both left (`sameVault` takes either side's fingerprints).

## Tests

- `hooks/useVault.rotateSecret.test.tsx`, `hooks/useVault.pairAgain.test.tsx`,
  `sync/former-groups.test.ts`, `sync/sync-keys.test.ts`, and the extension's
  `background/sync.test.ts` ("a disconnect from a view"): ordering, rollback, the held group,
  attachments, lineage. Each new case was checked against a mutation of the code it covers.
- `e2e/sync/rotate-secret.spec.ts`: a phone cut off by a rotation pairs again and keeps what it
  changed before and after it; the picker refuses the code; attachments open after a rotation and
  on a device that pairs again.
- `e2e/desktop-link/rotate-secret.spec.ts`: the desktop app rotates, nothing passes to or from the
  linked browser, and the browser links again keeping what it changed.
- `e2e/android/rotate-secret.spec.ts`: the same with the app on a device, in both directions.
