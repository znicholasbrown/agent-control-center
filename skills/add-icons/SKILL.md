---
name: add-icons
description: Add custom project icons to the status page's icon picker, such as product logos, brand logos, or other SVG icons, from a repo's main clone or from SVG files the user supplies. Use when the user wants more icons, brand logos, or the icons from a project's repos in the picker.
---

# /add-icons

Usage: `/add-icons [repo or folder]`. The picker shows Lucide's icons plus
the center's own icons in `icons/`. This skill copies more SVG files into
`icons/` and puts each one in a category.

Resolve the control-center root first. Run the resolver exactly as written:

    ~/.config/agent-control-center/resolve

Its output is `$CC` below.

## Categories

`$CC/icons/sets.json` lists the categories in picker order. The template
ships four:

- `general`: icons that fit none of the others. The picker shows these
  after Lucide's icons.
- `brands`: logos of products, companies, and tools.
- `status`: states and results, such as running, failed, or warning.
- `languages`: programming languages and file types, such as Python,
  SQL, JSON, or CSV.

A one-color icon takes the project's color; a multi-color icon, such as
a logo, keeps its own colors. Put each file in exactly one category: a
file listed in two shows twice in search.

Add a new category only when the user asks for one. Each category gets
its own button in the picker, so a category per repo makes the picker
harder to use. A category's `icon` key names the Lucide icon on its
button (see lucide.dev/icons).

## Steps

1. **See what exists.** Read `$CC/icons/sets.json` and
   `$CC/icons/index.json`. Do not add a source that is already listed.
2. **Find the files.**
   - From a repo: find its read-only main clone with
     `ls -d $CC/projects/*/code/<repo>/main`. If there is none, ask the
     user which project should clone it; do not clone it yourself. List
     the folders that hold SVG files:
     `git -C <clone> ls-files '*.svg' | grep -v node_modules | sed 's|/[^/]*$||' | sort | uniq -c | sort -rn`.
     Icons are usually in folders named `icons`, `logos`, `brand`, or
     `assets`, and in `public/`.
   - From somewhere else (a download, a design export, files the user
     attached): copy the SVG files into `$CC/icons/added/<category>/`
     and use a source without `repo`. Files in a repo clone change when
     the repo changes; files in `icons/added/` stay as they are.
3. **Leave out what is not an icon.** Backgrounds, banners,
   illustrations, and screenshots look wrong at 16 pixels. A wide
   `viewBox` (more than about 2:1) or a file over 20 KB is usually one
   of these. Use `exclude` for them.
4. **Sort into categories.** One folder can feed several categories:
   list it once per category, with `include` for the files that belong
   there, and `exclude` the same files from its other entries.
5. **Edit `$CC/icons/sets.json`.** Add each source to its category.
   Sources come in priority order: when two different files get the
   same name in one category, the first one wins, so put the
   best-quality set of logos first. Source keys:
   - `repo` (optional): the repo name; without it, `path` is inside the
     center.
   - `path`: a folder (its `.svg` files, not recursive) or one `.svg`
     file.
   - `include`, `exclude`: file-name patterns; `*` matches any run of
     characters.
   - `strip`: name parts to remove, such as `"tool-"` or `"-color"`.
   - `prefix`: a word to put in front of each name, such as the product
     name for its own logo files.
   - `name`: the icon name for a one-file source.
6. **Sync.** Run `$CC/bin/icons sync`. It copies the files to
   `icons/<category>/`, refuses unsafe files (script, outside links),
   and writes `icons/index.json`. Read its report:
   - "Sources not found": fix the path.
   - "Skipped": unsafe or not an SVG; leave these out.
   - "Same name as an earlier icon": reorder the sources, or use
     `strip` or `prefix`.
   Then check the names in `icons/<category>/`. A name says what the
   icon shows: `github-mark`, not `dark` or `favicon`. Fix vague names
   with `prefix` or `name` and sync again.
7. **Report.** Tell the user how many icons each category has now and
   which sources you added. The status page shows them on the next
   reload. `icons/` is outside what agents may commit, so tell the user
   to commit `icons/` when they want other machines to have the icons.

## Rules

- Never edit files in a repo's `main` clone. Read them only.
- Use a custom icon in a `PROJECT.md` as `icon: <category>/<name>`.
