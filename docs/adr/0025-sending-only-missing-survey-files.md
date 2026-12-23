# Sending a survey transfers only the files the receiver lacks

**Accepted · 2026-12-21** · implemented for skAItch Desktop, 2026-12-22

Today a survey is sent as one archive identified by its hash (ADR 0011), so correcting a single cote sends every photo again. Room captures (ADR 0024) make this untenable. The phone will instead send the list of the survey's files (data, photos, posed images) with their fingerprints; the receiver answers with those it lacks, and only those are transferred.

Each send still produces a **complete revision**, recorded once every listed file has been received and checked. A file used by several revisions is stored once and deleted when no revision uses it any more. An interrupted send resumes the same way. Existing photos benefit too.

This amends ADR 0011, which uploads the survey file as is. The rest of it stands: one-way sending, no merging, optional account, pairing key.

The exported survey file does not change in principle (ADR 0006): one self-contained archive, room captures included. For now the export leaves the captures out and says so, because the phone still assembles the whole archive in memory.

## Desktop first

skAItch Desktop receives room captures first, over the local network: no hosting cost, and no images of homes stored online. The protocol is shared with the web from the start. The web keeps receiving the survey and its photos, and the Survey app says that room captures are not accepted there yet. The web inbox stores surveys in Firestore in 700 KB pieces, which is unsuited to this volume; opening it needs another storage, quotas and a retention period.

A receiver announces in its answer to `hello` that it takes files one by one. Any other receiver (the web, an older Desktop) gets the single archive as before, without the captures, in the format version it already reads.

Captures stay in the inbox of the computer that received them. The project only refers to them, so it does not grow by several megabytes per room; opened on another computer, it shows that the images are not there.

## Considered Options

- Everything in one archive with higher limits: every correction sends everything again.
- One separate file per captured room: lighter corrections, but the export is no longer self-contained and photos gain nothing.
- Strongly reduced images: fits the current limits but loses the detail that tells finishes apart.
- Differences down to each cote: the survey data is small, so this adds complexity for almost no gain.
- Two-way synchronisation: still rejected, for the reasons in ADR 0011.

## Consequences

- The 100 MB sending limit and the 256 MB unpacked limit must be revised, and the phone must stop assembling the whole archive in memory.
- Reading a survey currently fails when a referenced photo is missing. A room capture that was not received must instead be reported without blocking the import.
- Deleting a revision must check which files other revisions still use.
- A filmed image can be deleted on either side. On the phone it leaves the session, so the next send no longer lists it; the receiver reads a session from its latest revision. On the computer its content is erased but its fingerprint is kept, so later sends do not transfer it again. It comes back only if every revision that lists it is deleted, then the survey is sent again.
- A photo deleted in skAItch leaves the project, not the survey on the phone: the storey remembers it, and importing the survey again leaves it out.

## Open point

What the web editor does with an exported survey file that contains room captures, imported by hand, is not decided.
