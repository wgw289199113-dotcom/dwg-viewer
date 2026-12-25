"""做快捷指令「用DWG看图打开」：微信分享来的图纸转成文字，放在网址 # 后面交给看图网页。
加 --sign 时把这条指令（不含任何图纸）送去 shortcuty 签名，iPhone 只认签过名的。"""
import hashlib, plistlib, sys, uuid
from pathlib import Path
from urllib.request import Request, urlopen
SITE='https://wgw289199113-dotcom.github.io/dwg-viewer/'
FULL='--full' in sys.argv  # 全屏试用版：webapp:// 前缀让系统打开主屏幕上的图标，不进 Safari（苹果没有公开说明，要真机验证）
NAME='DWG看图全屏' if FULL else '用DWG看图打开'
OUT=Path(__file__).resolve().parents[1]/'viewer/public'/('open-dwg-full.shortcut' if FULL else 'open-dwg.shortcut')
uid=lambda t:str(uuid.uuid5(uuid.NAMESPACE_URL,'urn:dwg-phone:v1:'+('full:' if FULL else '')+t)).upper()
act=lambda k,t,**p:dict(WFWorkflowActionIdentifier='is.workflow.actions.'+k,WFWorkflowActionParameters=dict(UUID=uid(t),**p))
att=lambda v:dict(WFSerializationType='WFTextTokenAttachment',Value=v)
ref=lambda t,l:att(dict(Type='ActionOutput',OutputUUID=uid(t),OutputName=l))
def rich(*parts):
    s='';at={}
    for p in parts:
        if isinstance(p,str): s+=p
        else: at['{%d, 1}'%len(s)]=p['Value']; s+='\ufffc'
    return dict(WFSerializationType='WFTextTokenString',Value=dict(string=s,attachmentsByRange=at))
file,b64=ref('item','Item from List'),ref('b64','Base64 Encoded')
actions=[
    act('getitemfromlist','item',WFItemSpecifier='First Item',WFInput=att({'Type':'ExtensionInput'})),
    act('getitemname','name',WFInput=file),
    act('urlencode','enc',WFEncodeMode='Encode',WFInput=rich(ref('name','Name'))),
    act('base64encode','b64',WFInput=file,WFEncodeMode='Encode',WFBase64LineBreakMode='None'),
    # 备用：万一图太大网址带不动，打开网页后点「粘贴」也能看。只留在本机，不同步到别的设备
    act('gettext','packet',WFTextActionText=rich(ref('name','Name'),'\n',b64)),
    act('setclipboard','clip',WFInput=ref('packet','Text'),WFLocalOnly=True),
    act('url','url',WFURLActionURL=rich(('webapp://' if FULL else '')+SITE+'#n=',ref('enc','URL Encoded Text'),'&b=',b64)),
    act('openurl','open',WFInput=ref('url','URL'))]
flow={'WFWorkflowName':NAME,'WFWorkflowTypes':['ActionExtension'],'WFWorkflowHasShortcutInputVariables':True,
    'WFWorkflowInputContentItemClasses':['WFGenericFileContentItem'],'WFWorkflowOutputContentItemClasses':[],'WFWorkflowImportQuestions':[],
    'WFWorkflowIcon':{'WFWorkflowIconStartColor':463140863,'WFWorkflowIconGlyphNumber':59511},
    'WFWorkflowClientVersion':'4018.0.4','WFWorkflowMinimumClientVersion':900,'WFWorkflowMinimumClientVersionString':'900','WFWorkflowActions':actions}
raw=plistlib.dumps(flow,fmt=plistlib.FMT_BINARY); print('未签名',len(raw))
if '--sign' in sys.argv:
    r=urlopen(Request('https://sign.shortcuty.app/api/v1/sign',raw,{'Content-Type':'application/octet-stream','X-Filename':'open-dwg.shortcut','Accept':'application/octet-stream','User-Agent':'curl/8'}),timeout=60)
    s=r.read(); assert s[:4]==b'AEA1',s[:200]
    for h,v in(('X-Shortcut-Input-SHA256',raw),('X-Shortcut-Signed-SHA256',s)): print(h,r.headers.get(h,'').lower()==hashlib.sha256(v).hexdigest())
    OUT.write_bytes(s); print('已签名',len(s))
