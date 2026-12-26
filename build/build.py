import os,shutil,subprocess,secrets,zipfile,json,sys
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)));W=R+'/build/win'
def fetch():
    for pkg,d in (('@ffmpeg-installer/win32-x64@4.1.0','ffmpeg-installer-win32-x64-4.1.0'),('@ffprobe-installer/win32-x64@5.1.0','ffprobe-installer-win32-x64-5.1.0'),('@napi-rs/canvas-win32-x64-msvc@0.1.100','napi-rs-canvas-win32-x64-msvc-0.1.100')):
        t=W+'/'+d
        if os.path.exists(t+'/package'):continue
        os.makedirs(t,exist_ok=True);subprocess.run(['npm','pack',pkg,'--silent'],cwd=t,check=True)
        subprocess.run(['tar','xzf',d+'.tgz'],cwd=t,check=True)
fetch()
S=R+'/build/stage';D=R+'/dist'
shutil.rmtree(S,ignore_errors=True);shutil.rmtree(D,ignore_errors=True);os.makedirs(S);os.makedirs(D)
tok=secrets.token_hex(24)
ig=shutil.ignore_patterns('node_modules','test','previews','scripts','*.log','__pycache__')
b=S+'/mcpb';shutil.copytree(R+'/server',b+'/server',ignore=ig);shutil.copytree(R+'/media',b+'/media',ignore=ig)
subprocess.run(['npm','ci','--omit=dev','--silent'],cwd=b+'/server',check=True)
c=b+'/media/node_modules/@napi-rs';os.makedirs(c)
shutil.copytree(R+'/media/node_modules/@napi-rs/canvas',c+'/canvas')
shutil.copytree(W+'/napi-rs-canvas-win32-x64-msvc-0.1.100/package',c+'/canvas-win32-x64-msvc')
os.makedirs(b+'/server/bin')
shutil.copy(W+'/ffmpeg-installer-win32-x64-4.1.0/package/ffmpeg.exe',b+'/server/bin');shutil.copy(W+'/ffprobe-installer-win32-x64-5.1.0/package/ffprobe.exe',b+'/server/bin')
open(b+'/server/bin/LISANS.txt','w').write('ffmpeg 4.1 ve ffprobe 5.1: GPLv3 (https://www.gnu.org/licenses/gpl-3.0.html). Kaynak: https://ffmpeg.org/download.html - paketler: npm @ffmpeg-installer/win32-x64 4.1.0, @ffprobe-installer/win32-x64 5.1.0\n')
def sub(p):
    s=open(p,encoding='utf8').read();assert '__BRIDGE_TOKEN__' in s;open(p,'w',encoding='utf8').write(s.replace('__BRIDGE_TOKEN__',tok))
sub(b+'/server/src/token.mjs')
shutil.copy(R+'/build/manifest.json',b);shutil.copy(R+'/build/icon.png',b)
p=S+'/panel';shutil.copytree(R+'/panel',p,ignore=ig);sub(p+'/token.js')
def z(out,src,prefix=''):
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as f:
        for d,_,fs in sorted(os.walk(src)):
            for n in sorted(fs):
                q=os.path.join(d,n);i=zipfile.ZipInfo(prefix+os.path.relpath(q,src).replace(os.sep,'/'),(2026,12,25,0,0,0));i.external_attr=0o100644<<16;i.compress_type=zipfile.ZIP_DEFLATED;f.writestr(i,open(q,'rb').read())
k=D+'/DigituvaKurgu';os.makedirs(k+'/yedek')
z(k+'/DigituvaKurgu-Premiere.ccx',p,'com.digituva.kurgu/');z(k+'/yedek/DigituvaKurgu-Premiere-2.ccx',p)
subprocess.run(['npx','-y','@anthropic-ai/mcpb','pack',b,k+'/DigituvaKurgu-Claude.mcpb'],check=True,stdout=subprocess.DEVNULL)
shutil.copy(R+'/build/KUR.bat',k)
if os.path.exists(R+'/build/OKU.txt'):shutil.copy(R+'/build/OKU.txt',k)
z(D+'/DigituvaKurgu.zip',k,'DigituvaKurgu/')
subprocess.run(['du','-ah',D])
