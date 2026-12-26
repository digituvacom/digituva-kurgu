#!/usr/bin/env python3
"""Build media/fonts from downloaded google/fonts sources.
Usage: build-fonts.py <source-dir>   (one sub-directory per google/fonts family)
Rejects every font whose cmap misses a Turkish character or maps one to an empty glyph.
Fonts with a Reserved Font Name are shipped byte-for-byte unmodified; only fonts without one are instanced and reduced to Latin."""
import sys, os, re, json, shutil, subprocess
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.subset import Subsetter, Options
SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'fonts')
NEED = 'ğĞüÜşŞıİöÖçÇâîû&'
BASE = 'https://raw.githubusercontent.com/google/fonts/main/ofl/'
# id | family | category | dir | file(None=auto) | axes to instance
L = [
 ('great-vibes','Great Vibes','script','greatvibes','GreatVibes-Regular.ttf',None),
 ('alex-brush','Alex Brush','script','alexbrush','AlexBrush-Regular.ttf',None),
 ('allura','Allura','script','allura','Allura-Regular.ttf',None),
 ('parisienne','Parisienne','script','parisienne','Parisienne-Regular.ttf',None),
 ('pinyon-script','Pinyon Script','script','pinyonscript','PinyonScript-Regular.ttf',None),
 ('dancing-script','Dancing Script','script','dancingscript','DancingScript[wght].ttf',None),
 ('italianno','Italianno','script','italianno','Italianno-Regular.ttf',None),
 ('sacramento','Sacramento','script','sacramento','Sacramento-Regular.ttf',None),
 ('petit-formal','Petit Formal Script','script','petitformalscript','PetitFormalScript-Regular.ttf',None),
 ('mea-culpa','Mea Culpa','script','meaculpa','MeaCulpa-Regular.ttf',None),
 ('ephesis','Ephesis','script','ephesis','Ephesis-Regular.ttf',None),
 ('windsong','WindSong','script','windsong','WindSong-Regular.ttf',None),
 ('luxurious-script','Luxurious Script','script','luxuriousscript','LuxuriousScript-Regular.ttf',None),
 ('imperial-script','Imperial Script','script','imperialscript','ImperialScript-Regular.ttf',None),
 ('corinthia','Corinthia','script','corinthia','Corinthia-Regular.ttf',None),
 ('marck-script','Marck Script','script','marckscript','MarckScript-Regular.ttf',None),
 ('playfair','Playfair Display','serif','playfairdisplay','PlayfairDisplay[wght].ttf',None),
 ('playfair-italic','Playfair Display Italic','serif','playfairdisplay','PlayfairDisplay-Italic[wght].ttf',None),
 ('cormorant','Cormorant Garamond Medium','serif','cormorantgaramond','CormorantGaramond[wght].ttf',{'wght':500}),
 ('cormorant-italic','Cormorant Garamond Medium Italic','serif','cormorantgaramond','CormorantGaramond-Italic[wght].ttf',{'wght':500}),
 ('cormorant-upright','Cormorant Upright Medium','serif','cormorantupright','CormorantUpright-Medium.ttf',None),
 ('cinzel','Cinzel Medium','serif','cinzel','Cinzel[wght].ttf',{'wght':550}),
 ('eb-garamond','EB Garamond','serif','ebgaramond','EBGaramond[wght].ttf',{'wght':450}),
 ('fraunces','Fraunces Soft','serif','fraunces','Fraunces[SOFT,WONK,opsz,wght].ttf',{'opsz':100,'wght':400,'SOFT':60,'WONK':0}),
 ('marcellus','Marcellus','serif','marcellus','Marcellus-Regular.ttf',None),
 ('forum','Forum','serif','forum','Forum-Regular.ttf',None),
 ('gilda-display','Gilda Display','serif','gildadisplay','GildaDisplay-Regular.ttf',None),
 ('libre-caslon','Libre Caslon Display','serif','librecaslondisplay','LibreCaslonDisplay-Regular.ttf',None),
 ('instrument-italic','Instrument Serif Italic','serif','instrumentserif','InstrumentSerif-Italic.ttf',None),
 ('bellefair','Bellefair','serif','bellefair','Bellefair-Regular.ttf',None),
 ('montserrat','Montserrat Medium','sans','montserrat','Montserrat[wght].ttf',{'wght':500}),
 ('montserrat-bold','Montserrat Bold','sans','montserrat','Montserrat[wght].ttf',{'wght':700}),
 ('jost','Jost','sans','jost','Jost[wght].ttf',None),
 ('quicksand','Quicksand Light','sans','quicksand','Quicksand[wght].ttf',None),
 ('outfit','Outfit Light','sans','outfit','Outfit[wght].ttf',{'wght':300}),
 ('poiret-one','Poiret One','sans','poiretone','PoiretOne-Regular.ttf',None),
 ('cinzel-decorative','Cinzel Decorative','display','cinzeldecorative','CinzelDecorative-Regular.ttf',None),
 ('abril-fatface','Abril Fatface','display','abrilfatface','AbrilFatface-Regular.ttf',None),
 ('yeseva-one','Yeseva One','display','yesevaone','YesevaOne-Regular.ttf',None),
 ('dm-serif','DM Serif Display','display','dmserifdisplay','DMSerifDisplay-Regular.ttf',None),
 ('caveat','Caveat SemiBold','handwritten','caveat','Caveat[wght].ttf',{'wght':600}),
 ('amatic-sc','Amatic SC Bold','handwritten','amaticsc','AmaticSC-Bold.ttf',None),
 ('bad-script','Bad Script','handwritten','badscript','BadScript-Regular.ttf',None),
 ('kalam','Kalam','handwritten','kalam','Kalam-Regular.ttf',None),
 ('bebas-neue','Bebas Neue','condensed','bebasneue','BebasNeue-Regular.ttf',None),
 ('oswald','Oswald','condensed','oswald','Oswald[wght].ttf',None),
 ('antonio','Antonio SemiBold','condensed','antonio','Antonio[wght].ttf',{'wght':600}),
 ('league-gothic','League Gothic','condensed','leaguegothic','LeagueGothic[wdth].ttf',None),
 ('anton','Anton','condensed','anton','Anton-Regular.ttf',None),
 ('six-caps','Six Caps','condensed','sixcaps','SixCaps.ttf',None),
]
def ok(t):
    cm = t.getBestCmap(); gs = t.getGlyphSet()
    from fontTools.pens.boundsPen import BoundsPen
    for ch in NEED:
        if ord(ch) not in cm: return 'cmap lacks ' + ch
        p = BoundsPen(gs); gs[cm[ord(ch)]].draw(p)
        if not p.bounds: return 'empty glyph ' + ch
        base = {'ğ':'g','Ğ':'G','ş':'s','Ş':'S','İ':'I','ç':'c','Ç':'C','ü':'u','ö':'o'}.get(ch)
        if base:
            q = BoundsPen(gs); gs[cm[ord(base)]].draw(q)
            if q.bounds == p.bounds: return 'no diacritic on ' + ch
    def b(ch):
        p = BoundsPen(gs); gs[cm[ord(ch)]].draw(p); return p.bounds
    if b('İ')[3] <= b('I')[3] + 20: return 'capital İ has no dot'
    unicase = abs(b('i')[3] - b('I')[3]) < 0.25 * b('I')[3] and b('a')[3] > 0.7 * b('A')[3]
    if b('ı')[3] >= b('i')[3] and not unicase: return 'ı looks like i'
    return ''
def caps_only(t):
    # lowercase drawn as (small) capitals: 'i' would read as 'I', so text must be upper-cased with Turkish rules
    cm = t.getBestCmap(); gs = t.getGlyphSet()
    from fontTools.pens.boundsPen import BoundsPen
    def b(ch):
        p = BoundsPen(gs); gs[cm[ord(ch)]].draw(p); return p.bounds
    return b('i')[3] <= b('ı')[3] * 1.08
shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(os.path.join(OUT, 'licenses'), exist_ok=True)
cat = []
for id_, fam, c, d, f, axes in L:
    src = os.path.join(SRC, d, f)
    if not os.path.exists(src):
        url = BASE + d + '/' + f.replace('[','%5B').replace(']','%5D').replace(',','%2C')
        if subprocess.run(['curl','-sSf','-m','90','-o',src,url]).returncode: print('REJECT', id_, 'download'); continue
    lic = open(os.path.join(SRC, d, 'OFL.txt'), encoding='utf8', errors='replace').read()
    rfn = bool(re.search(r'with Reserved Font Name', lic))
    t = TTFont(src); why = ok(t)
    if why: print('REJECT', id_, why); continue
    out = os.path.join(OUT, id_ + '.ttf')
    if axes:
        if rfn: print('REJECT', id_, 'reserved name, cannot instance'); continue
        full = {a.axisTag: axes.get(a.axisTag, a.defaultValue) for a in t['fvar'].axes}
        t = instancer.instantiateVariableFont(t, full)
        o = Options(); o.layout_features = ['*']; o.name_IDs = ['*']; o.notdef_outline = True
        sub = Subsetter(o); sub.populate(unicodes=[*range(0x20, 0x250), *range(0x2000, 0x2070), 0x20BA, 0x20AC, 0x2122, 0x2665, *range(0x300, 0x330)]); sub.subset(t); t.save(out)
    else: shutil.copyfile(src, out)
    open(os.path.join(OUT, 'licenses', d + '-OFL.txt'), 'w', encoding='utf8').write(lic)
    cat.append(dict(id=id_, family=fam, category=c, file='fonts/' + id_ + '.ttf', license='OFL-1.1', licenseFile='fonts/licenses/' + d + '-OFL.txt', source='https://github.com/google/fonts/tree/main/ofl/' + d, modified=bool(axes), capsOnly=caps_only(t)))
json.dump(cat, open(os.path.join(OUT, 'fonts.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print(len(cat), 'fonts')
