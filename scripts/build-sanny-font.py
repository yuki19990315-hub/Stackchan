"""Create the Sanny Japanese font from the pinned OFL Noto Sans JP source.
Requires fonttools==4.69.1. Pass the downloaded NotoSansJP-VF.ttf explicitly.
"""
from pathlib import Path
import argparse,hashlib,json
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools import subset

parser=argparse.ArgumentParser()
parser.add_argument('font_source',type=Path)
parser.add_argument('--license',required=True,type=Path)
args=parser.parse_args()
expected_source='f4b373b226668ee33a6e54b02823dcd2d1209f17159f777421ae8c2275160369'
if hashlib.sha256(args.font_source.read_bytes()).hexdigest()!=expected_source:
    raise SystemExit('Pinned Noto Sans JP source SHA-256 mismatch')
root=Path(__file__).resolve().parent.parent
out=root/'port/overlay/firmware/host/platforms/sanny/fonts'
out.mkdir(parents=True,exist_ok=True)
legacy=root/'upstream/stack-chan/firmware/host/modules/ui/assets/fonts/k8x12-chars.txt'
wanted={ord(c) for c in legacy.read_text('utf-8') if 32<=ord(c)<0xFFFF}|set(range(32,127))
font=TTFont(args.font_source,recalcTimestamp=False)
available=set(font.getBestCmap())
selected=sorted(wanted&available)
missing=sorted(wanted-available)
print('Instantiating Noto Sans JP at wght=400;',len(selected),'characters; missing',missing,flush=True)
instantiateVariableFont(font,{'wght':400},inplace=True)
options=subset.Options()
options.recalc_timestamp=False
options.name_IDs=['*']
options.name_legacy=True
options.name_languages=['*']
subsetter=subset.Subsetter(options=options)
subsetter.populate(unicodes=selected)
subsetter.subset(font)
names={1:'SannyJP',2:'Regular',3:'SannyJP Regular 2.004 subset',4:'SannyJP Regular',6:'SannyJP-Regular',16:'SannyJP',17:'Regular'}
for record in font['name'].names:
    if record.nameID in names:
        record.string=names[record.nameID].encode(record.getEncoding(),errors='replace')
target=out/'SannyJP-Regular.ttf'
font.save(target)
(out/'SannyJP-chars.txt').write_text(''.join(chr(c) for c in selected),'utf-8')
(out/'SannyJP-OFL.txt').write_bytes(args.license.read_bytes())
(out/'SOURCE.json').write_text(json.dumps({
  'source':'https://github.com/notofonts/noto-cjk/blob/Sans2.004/Sans/Variable/TTF/Subset/NotoSansJP-VF.ttf',
  'source_sha256':hashlib.sha256(args.font_source.read_bytes()).hexdigest(),
  'output_sha256':hashlib.sha256(target.read_bytes()).hexdigest(),
  'fonttools':'4.69.1','axis':{'wght':400},'characters':len(selected),
  'excluded_legacy_symbols':[f'U+{c:04X}' for c in missing],
  'license':'SIL Open Font License 1.1',
},indent=2)+'\n','utf-8')
print('Saved',target.stat().st_size,'bytes',flush=True)
