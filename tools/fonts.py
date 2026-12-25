"""把开源字体（SIL OFL）裁成手机用的小字体。中文留 GB2312 全部常用字。"""
import json,sys,urllib.request
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools import subset
R=Path(__file__).resolve().parents[1]; O=R/'viewer/public/cad-data/fonts'; C=R/'tools/_font_src'; O.mkdir(parents=True,exist_ok=True); C.mkdir(exist_ok=True)
SRC={'NotoSansSC':'https://raw.githubusercontent.com/google/fonts/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf','Arimo':'https://raw.githubusercontent.com/google/fonts/main/ofl/arimo/Arimo%5Bwght%5D.ttf'}
LIC={'NotoSansSC':'https://raw.githubusercontent.com/google/fonts/main/ofl/notosanssc/OFL.txt','Arimo':'https://raw.githubusercontent.com/google/fonts/main/ofl/arimo/OFL.txt'}
for n in SRC:
    for u,p in((SRC[n],C/(n+'.ttf')),(LIC[n],O/(n+'-OFL.txt'))):
        if not p.exists(): p.write_bytes(urllib.request.urlopen(u,timeout=60).read())
gb={ord(bytes([a,b]).decode('gb2312')) for a in range(0xA1,0xF8) for b in range(0xA1,0xFF) if bytes([a,b]).decode('gb2312','ignore')}
base=set(range(0x20,0x17F))|set(range(0x370,0x400))|{0x2205,0x2300,0x2220,0x00B1,0x2264,0x2265,0x2248,0x25B3,0x25A1,0x2016,0x2018,0x2019,0x201C,0x201D,0x2013,0x2014,0x2022,0x2026,0x2032,0x2033,0x00D7}
for n,u in(('Arimo',base),('NotoSansSC',base|gb)):
    f=instantiateVariableFont(TTFont(C/(n+'.ttf')),{'wght':400})
    o=subset.Options(); o.layout_features=[]; o.hinting=False; o.name_IDs=['*']; o.notdef_outline=True
    s=subset.Subsetter(o); s.populate(unicodes=u); s.subset(f); f.save(O/(n+'.ttf')); print(n,(O/(n+'.ttf')).stat().st_size,len(f.getBestCmap()))
latin=['arialbd', 'arialbi', 'ariali', 'arialn', 'arialnb', 'ariblk', 'arial narrow', 'arial black', 'arial bold', 'timesbd', 'timesi', 'calibrib', 'calibril', 'tahomabd', 'verdanab', 'segoeui', 'cour', 'courbd', 'courier new', 'consola', 'consolas', 'cambria', 'cambria math', 'century gothic', 'gothic', 'trebuc', 'trebuchet ms', 'georgia', 'roboto', 'roboto condensed', 'bahnschrift', 'archquik', 'stylus bt', 'city blueprint', 'country blueprint']+['arimo','arial','Arial','arial ce','arial unicode ms','helvetica','swiss 721','calibri','tahoma','verdana','segoe ui','times new roman','times','romans','txt','simplex','romand','romanc','romant','monotxt','isocp','isocp2','isocp3','isoct','isoct2','isoct3','iso','gbenor','gbeitc','italic','italicc','italict','complex','bold','tssdeng','simplex8','ltypeshp','iso3098','isocpeur','isocteur']
han=['notosanssc','simsun','宋体','stsong','nsimsun','simsun-extb','simfang','fangsong','fangsong_gb2312','仿宋_gb2312','仿宋','fsgb2312','simkai','kaiti','kaiti_gb2312','楷体_gb2312','楷体','simhei','黑体','msyh','microsoft yahei','微软雅黑','gbcbig','bigfont','chineset','hztxt','hzfs','cstwz','tssdchn','文字-表格','__仿宋_图框文字','中南符号','standard','jrs','extfont','extfont2','@extfont2']
json.dump([{'file':'Arimo.ttf','name':latin,'type':'mesh'},{'file':'NotoSansSC.ttf','name':han,'type':'mesh'}],open(O/'fonts.json','w',encoding='utf8'),ensure_ascii=False)
