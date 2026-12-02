"""Step 2: turn the Wikivoyage dump into structured guides for every destination under India.

Output: data/work/voyage_pages.json  [{title, slug, path, intro, sections{}, listings[]}]
Each section is plain text, one line per paragraph or listing ("Name. Description"); sub-headings inside a
section are kept as lines "=== Climate ===" (js/assistant.js subsection() finds them). HTML entities are decoded.
Reads the already-downloaded dump: about 4 minutes.
A listing is {type, name, alt, lat, lon, content, price, hours, address, phone, url}.
Text is Wikivoyage, licensed CC BY-SA 4.0: the app credits it.
"""
import bz2
import html
import os
import re
import time
import xml.etree.ElementTree as ET

from common import RAW, WORK, in_box, jdump, log

DUMP = os.environ.get('DUMP') or os.path.join(RAW, 'enwikivoyage-latest-pages-articles.xml.bz2')
ROOT_TITLE = 'India'
LISTING_TYPES = {'see', 'do', 'eat', 'drink', 'buy', 'sleep', 'listing'}


def pages():
    """Yield (title, wikitext) for main-namespace, non-redirect pages."""
    with bz2.open(DUMP, 'rb') as f:
        title, ns, text, redirect = None, None, None, False
        for ev, el in ET.iterparse(f, events=('end',)):
            tag = el.tag.rsplit('}', 1)[-1]
            if tag == 'title':
                title = el.text
            elif tag == 'ns':
                ns = el.text
            elif tag == 'redirect':
                redirect = True
            elif tag == 'text':
                text = el.text or ''
            elif tag == 'page':
                if ns == '0' and not redirect and title:
                    yield title, text
                title, ns, text, redirect = None, None, None, False
                el.clear()


PART_OF = re.compile(r'\{\{\s*IsPartOf\s*\|\s*([^}|]+?)\s*(?:\||\}\})', re.I)


def india_titles():
    parent = {}
    n = 0
    for title, text in pages():
        n += 1
        m = PART_OF.search(text or '')
        if m:
            parent[title] = m.group(1).replace('_', ' ').strip()
    children = {}
    for c, p in parent.items():
        children.setdefault(p, []).append(c)
    out, stack = {}, [(ROOT_TITLE, [ROOT_TITLE])]
    while stack:
        t, path = stack.pop()
        for c in children.get(t, []):
            if c not in out:
                out[c] = path
                stack.append((c, path + [c]))
    log('  %d pages scanned, %d under India' % (n, len(out)))
    return out


# ---------------------------------------------------------------- wikitext helpers
def split_templates(text):
    """Top-level {{...}} templates as (start, end) spans, honouring nesting."""
    spans, depth, start, i = [], 0, 0, 0
    while i < len(text) - 1:
        two = text[i:i + 2]
        if two == '{{':
            if depth == 0:
                start = i
            depth += 1
            i += 2
        elif two == '}}' and depth:
            depth -= 1
            i += 2
            if depth == 0:
                spans.append((start, i))
        else:
            i += 1
    return spans


def split_params(body):
    parts, depth, cur, i = [], 0, '', 0
    while i < len(body):
        two = body[i:i + 2]
        if two in ('{{', '[['):
            depth += 1; cur += two; i += 2
        elif two in ('}}', ']]'):
            depth = max(0, depth - 1); cur += two; i += 2
        elif body[i] == '|' and depth == 0:
            parts.append(cur); cur = ''; i += 1
        else:
            cur += body[i]; i += 1
    parts.append(cur)
    return parts


def plain(s):
    s = re.sub(r'<ref[^>]*>.*?</ref>|<ref[^>]*/>', '', s or '', flags=re.S | re.I)
    s = re.sub(r'<ref[^>]*>', '', s, flags=re.I)             # an unclosed ref
    s = re.sub(r'<!--.*?-->', '', s, flags=re.S)
    s = re.sub(r'<br\s*/?>', ' ', s, flags=re.I)
    s = re.sub(r'<[^>]+>', '', s)
    s = html.unescape(s).replace('\xa0', ' ').replace('​', '')   # &nbsp; &amp; ...
    s = re.sub(r'\[\[(?:File|Image|Category):[^\]]*\]\]', '', s, flags=re.I)
    s = re.sub(r'\[\[([^\]|]*)\|([^\]]*)\]\]', r'\2', s)
    s = re.sub(r'\[\[([^\]]*)\]\]', r'\1', s)
    s = re.sub(r'\[https?://\S+\s+([^\]]+)\]', r'\1', s)
    s = re.sub(r'\[https?://\S+\]', '', s)
    s = re.sub(r"'{2,}", '', s)
    return re.sub(r'[ \t]+', ' ', s).strip()   # whitespace collapsed (newlines are kept)


def strip_templates(text):
    out, last = [], 0
    for a, b in split_templates(text):
        out.append(text[last:a]); last = b
    out.append(text[last:])
    return ''.join(out)


def listing_of(kind, body):
    params = {}
    for p in split_params(body)[1:]:
        if '=' in p:
            k, v = p.split('=', 1)
            params[k.strip().lower()] = v.strip()
    name = plain(params.get('name', ''))
    if not name:
        return None
    lst = {'type': kind if kind != 'listing' else params.get('type', 'see'), 'name': name}
    for src, dst in (('alt', 'alt'), ('address', 'address'), ('phone', 'phone'), ('hours', 'hours'), ('price', 'price'), ('url', 'url'),
                     ('content', 'content'), ('description', 'content')):
        v = plain(params.get(src, ''))
        if v and dst not in lst:
            lst[dst] = v[:700]
    try:
        la, lo = float(params.get('lat', '')), float(params.get('long', params.get('lon', '')))
        if in_box(la, lo):
            lst['lat'], lst['lon'] = round(la, 5), round(lo, 5)
    except ValueError:
        pass
    return lst


SUBHEAD = re.compile(r'^(={3,6})\s*([^=].*?)\s*\1$')


def parse_page(title, text):
    # sections: split on == Heading == (level 2 only; === sub-headings === stay inside their section as lines)
    heads = list(re.finditer(r'^==\s*([^=\n][^=\n]*?)\s*==\s*$', text, re.M))
    intro_raw = text[:heads[0].start()] if heads else text
    sections, listings = {}, []

    def convert(raw):
        """Wikitext to plain text, with each listing as a line 'Name. Description'."""
        lines, last = [], 0
        spans = split_templates(raw)
        buf = ''
        for a, b in spans:
            buf += raw[last:a]
            last = b
            body = raw[a + 2:b - 2]
            kind = body.split('|', 1)[0].strip().lower()
            if kind in LISTING_TYPES:
                l = listing_of(kind, body)
                if l:
                    listings.append(l)
                    buf += '\n' + l['name'] + '. ' + l.get('content', '') + '\n'
        buf += raw[last:]
        for ln in buf.split('\n'):
            h = SUBHEAD.match(ln.strip())
            if h:                       # a sub-heading stays as its own line: "=== Climate ===" (the app finds these)
                title = plain(h.group(2))
                if title:
                    lines.append('=== %s ===' % title)
                continue
            ln = plain(re.sub(r'^[*#:]+\s*', '', ln.strip()))
            if ln and not ln.startswith('=='):
                lines.append(ln)
        return '\n'.join(lines)

    intro = plain(strip_templates(intro_raw))
    intro = re.sub(r'\n{2,}', '\n', intro).strip()
    for i, h in enumerate(heads):
        end = heads[i + 1].start() if i + 1 < len(heads) else len(text)
        sections[h.group(1).strip().lower()] = convert(text[h.end():end])[:12000]
    return intro[:1500], sections, listings


def slug(t):
    return re.sub(r'[^a-z0-9]+', '-', t.lower()).strip('-')


def main():
    t0 = time.time()
    if not os.path.exists(DUMP):
        raise SystemExit('Missing %s (run tools/download.sh)' % DUMP)
    log('pass 1/2: finding the destinations under India ...')
    tree = india_titles()
    log('pass 2/2: reading them ...')
    out = []
    for title, text in pages():
        if title in tree:
            intro, sections, listings = parse_page(title, text)
            out.append({'title': title, 'slug': slug(title), 'path': tree[title], 'intro': intro, 'sections': sections, 'listings': listings})
    jdump(os.path.join(WORK, 'voyage_pages.json'), out)
    log('wrote %d guides, %d listings (%.0fs)' % (len(out), sum(len(p['listings']) for p in out), time.time() - t0))


if __name__ == '__main__':
    main()
