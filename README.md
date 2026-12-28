# StudySnap

**Bookmark a topic in a long ChatGPT conversation and save it for offline study.**

Mark the first and last messages, give the topic a name, and jump back to either end. Save a revision copy to read the whole exchange later, including code, equations, tables, and available images.

[Download StudySnap.zip](https://github.com/ankit-088/StudySnap/releases/latest/download/StudySnap.zip) · [Install in Chrome](#install-in-chrome) · [Release notes](https://github.com/ankit-088/StudySnap/releases/latest)

![StudySnap revision library showing a binary search explanation, highlighted Python code, and a time complexity formula](docs/images/library.png)

## Features

- **Bookmarks by conversation.** Search the current chat’s topics, rename a bookmark, adjust its markers, or undo a deletion.
- **Quick navigation.** Use the bookmark icon in ChatGPT to jump to a topic, or choose **Start** or **End** in the side panel.
- **Offline revision library.** Search saved topics across conversations with **Ctrl + K**. Read formatted answers, copy code, and enlarge diagrams.
- **Image recovery.** StudySnap checks captured images, retries missing ones, and reports what it could save.
- **Standalone HTML export.** Save a topic as a single file you can open in a browser without StudySnap or an internet connection.

## Install in Chrome

Use desktop Chrome 116 or later. You can install the extension directly from the source folder without a build step or API key.

1. [Download StudySnap.zip](https://github.com/ankit-088/StudySnap/releases/latest/download/StudySnap.zip) and extract it to a folder you plan to keep.
2. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing [manifest.json](manifest.json). If Chrome reports a missing manifest, open the folder and check which subfolder contains that file.
4. Open or refresh a conversation at [chatgpt.com](https://chatgpt.com/).
5. Click Chrome’s **Extensions** puzzle-piece icon and choose **StudySnap**. Pin it for quicker access.

## Save your first topic

Suppose one chat covers binary search, two pointers, and sliding windows. To save just the binary search explanation, start with your question and end with the last relevant reply.

| Choose the messages | Revisit the topic |
| --- | --- |
| ![New bookmark editor with a binary search question and reply marked](docs/images/editor.png) | ![Bookmarks for the current conversation with Start, End, and Open controls](docs/images/bookmarks.png) |

*The screenshots use sample study material.*

1. Choose **New bookmark** and enter a topic name such as **Binary search**.
2. In the chat, click **Mark start** under your question and **Mark end** under the last reply you want to include. Click a marker again to clear it.
3. Click **Save bookmark**. You can now jump to the original messages with **Start** and **End**.
4. For offline access, open the bookmark’s **⋯** menu, choose **Save for revision**, and confirm **Save locally**. Keep the conversation open until the save finishes.
5. Click **Open** on the bookmark or browse all saved topics in **Revision library**.

**To export a copy**, click **Export** in the reader and choose a folder. StudySnap creates a subfolder named after the conversation. Repeat exports get numbered filenames so you can keep earlier copies.

## Privacy and storage

StudySnap reads messages on `chatgpt.com` and can retrieve image previews from `images.openai.com`. It uses Chrome’s side panel and stores bookmarks and revision copies in your local Chrome profile. The `unlimitedStorage` permission accommodates image-heavy topics. Available disk space and memory still limit large saves.

**Export important topics before removing the extension or clearing its data.** Exported HTML files can contain private messages and images. Review them before sharing.

## Troubleshooting

| What happened? | What to do |
| --- | --- |
| The marking buttons are missing. | Refresh the ChatGPT tab after installing or reloading StudySnap. Open a conversation with messages. |
| A long topic failed to save. | Jump to **Start**, allow older messages to load, and retry **Save for revision**. An interrupted capture preserves the previous copy. |
| The saved copy is outdated. | Open the original chat, use **⋯ → Edit markers** if needed, then **⋯ → Update revision copy**. Export again to refresh your HTML file. |
| An image is missing. | Check that it loads in the original chat, then update the revision copy. Expired or inaccessible images may be unavailable. General file attachments are outside the export scope. |

To update a manual installation, replace the extension files in the same folder, click **Reload** on StudySnap at `chrome://extensions`, and refresh your ChatGPT tabs.

[Report a bug](https://github.com/ankit-088/StudySnap/issues/new) with your Chrome version, steps to reproduce, and what you expected. Redact personal information from screenshots.

## Development

Message detection and navigation live in `content.js` and `navigation.js`. The side panel manages bookmarks. `revision-capture.js` captures topics, and `revision.js` renders and exports them. Syntax highlighting uses the bundled [highlight.js library](vendor/highlight/LICENSE).

Image-heavy revisions transfer to the extension worker in acknowledged chunks. StudySnap checks the order, length and message count before saving the bookmark and revision together. A cancelled or interrupted transfer leaves the previous copy intact. The full revision still needs to fit in available memory.

The bookmark menus and library keep a lightweight list of topics in memory and follow local storage changes. The reader loads the selected revision on demand. Chrome versions without `storage.local.getKeys` still read all records once per view to build the list. Existing bookmarks need no migration.

StudySnap preserves language labels when saving a revision. The viewer bundles 192 highlight.js grammars for offline use and tries common languages for unlabeled snippets. Ambiguous snippets may show “Code”. Unknown labels and blocks of 50,000 characters or more retain their text without highlighting. Use **Update revision copy** in the original chat to recapture missing labels, then export again to refresh standalone files.

For math, StudySnap saves the TeX annotation and display mode when available. The viewer uses local [KaTeX 0.19.1](vendor/katex/LICENSE) with its WOFF2 fonts embedded in the stylesheet. Standalone exports include the rendered equations and fonts without loading scripts. Older copies and unsupported expressions use MathML. To restore formatting missing from an older copy, use **Update revision copy** in the original chat and export again.

Run the optional browser regressions with `node --test tests/*-browser.cjs` after installing `playwright-core` and its Chromium build in your development environment. They use isolated profiles and synthetic messages.

For a quick smoke test, bookmark a range with code and images, jump to both markers, save it for revision, then open the exported HTML offline and compare it with the original.
