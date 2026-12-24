# Public garden

The garden turns notes you mark as public into a static website. Modulo compiles
the site and hands it to you as a zip; it does not host it. Unpack it on any web
server.

## Publish a note

A note is public when it declares `visibility: public_garden` in one of these places
and no other place says something else:

- the note property `visibility`
- the note's frontmatter, at the top level or under `moduloProperties`

A contradiction keeps the note private.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/garden` | Preview: pages, withheld notes with reasons, warnings, digest |
| `GET /api/garden/site.zip` | The site |

Both need a signed-in user and cover only that user's notes. The preview names
private notes; do not publish it. There is no screen for this in the app yet.

## What happens to the content

| Content | Result |
| --- | --- |
| Link to a public note | Link, and an entry under "Linked from" on the target page |
| `[[Private note]]` | `(private note)` |
| `[[Private note\|alias]]`, and other links into the app | The visible text without the link |
| Raw HTML, HTML comments, `%% comments %%`, frontmatter | Removed |
| Email addresses, international phone numbers, IBANs | `(redacted)` |
| JPEG, PNG and GIF files attached to the note | Encoded again from the pixels; EXIF, GPS and other metadata are gone |
| Other images | Left out, with a warning |
| Tags, dates, authors, note ids | Not published |

## When a note is withheld

A marked note is left out when its finished page still

- names a private note: a title of several words, or of 12 characters or more. The
  comparison ignores case, accents and punctuation and includes link addresses.
- contains something that looks like a credential: a private key, a known token
  format, a password in a URL, or an assignment such as `password: …`. This also
  applies to text that would have been removed, such as comments.

A withheld note counts as private for all other pages.

**Limits.** A short one-word title of a private note only causes a warning, because
it is usually an ordinary word. The compiler cannot recognize a secret that looks
like normal prose, or anything visible inside a picture. Read the preview before you
upload the site.

## Reproducible output

The same notes give the same bytes. `SHA256SUMS` lists every file; the digest in the
preview is the hash of that list and is also the `ETag` of the zip.

Code: [`GardenCompiler`](../../backend/src/main/java/com/modulo/garden/GardenCompiler.java).
Leak tests: [`GardenLeakTest`](../../backend/src/test/java/com/modulo/garden/GardenLeakTest.java).
