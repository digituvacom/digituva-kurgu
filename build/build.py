import os,shutil,subprocess,zipfile,json,sys
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)));W=R+'/build/win'
def fetch():
    for pkg,d in (('@ffmpeg-installer/win32-x64@4.1.0','ffmpeg-installer-win32-x64-4.1.0'),('@ffprobe-installer/win32-x64@5.1.0','ffprobe-installer-win32-x64-5.1.0'),('@napi-rs/canvas-win32-x64-msvc@0.1.100','napi-rs-canvas-win32-x64-msvc-0.1.100'),('node-win-x64@22.24.0','node-win-x64-22.24.0')):
        t=W+'/'+d
        if os.path.exists(t+'/package'):continue
        os.makedirs(t,exist_ok=True);subprocess.run(['npm','pack',pkg,'--silent'],cwd=t,check=True)
        subprocess.run(['tar','xzf',d+'.tgz'],cwd=t,check=True)
fetch()
S=R+'/build/stage';D=R+'/dist'
shutil.rmtree(S,ignore_errors=True);shutil.rmtree(D,ignore_errors=True);os.makedirs(S);os.makedirs(D)
ig=shutil.ignore_patterns('node_modules','test','previews','scripts','*.log','__pycache__')
b=S+'/app';shutil.copytree(R+'/server',b+'/server',ignore=ig);shutil.copytree(R+'/media',b+'/media',ignore=ig)
subprocess.run(['npm','ci','--omit=dev','--silent'],cwd=b+'/server',check=True)
c=b+'/media/node_modules/@napi-rs';os.makedirs(c)
shutil.copytree(R+'/media/node_modules/@napi-rs/canvas',c+'/canvas')
shutil.copytree(W+'/napi-rs-canvas-win32-x64-msvc-0.1.100/package',c+'/canvas-win32-x64-msvc')
os.makedirs(b+'/server/bin')
shutil.copy(W+'/ffmpeg-installer-win32-x64-4.1.0/package/ffmpeg.exe',b+'/server/bin');shutil.copy(W+'/ffprobe-installer-win32-x64-5.1.0/package/ffprobe.exe',b+'/server/bin')
open(b+'/server/bin/LISANS.txt','w').write('ffmpeg 4.1 ve ffprobe 5.1: GPLv3 (https://www.gnu.org/licenses/gpl-3.0.html). Kaynak: https://ffmpeg.org/download.html - paketler: npm @ffmpeg-installer/win32-x64 4.1.0, @ffprobe-installer/win32-x64 5.1.0\n')
shutil.copy(W+'/node-win-x64-22.24.0/package/bin/node.exe',b);shutil.copy(R+'/build/claude-kaydi.mjs',b)
p=S+'/panel';shutil.copytree(R+'/panel',p,ignore=ig)
def z(out,src,prefix=''):
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as f:
        for d,_,fs in sorted(os.walk(src)):
            for n in sorted(fs):
                q=os.path.join(d,n);i=zipfile.ZipInfo(prefix+os.path.relpath(q,src).replace(os.sep,'/'),(2026,12,25,0,0,0));i.external_attr=0o100644<<16;i.compress_type=zipfile.ZIP_DEFLATED;f.writestr(i,open(q,'rb').read())
k=D+'/DigituvaKurgu';os.makedirs(k+'/yedek')
z(k+'/DigituvaKurgu-Premiere.ccx',p,'com.digituva.kurgu/');z(k+'/yedek/DigituvaKurgu-Premiere-2.ccx',p)
shutil.copy(R+'/build/OKU.txt',k)
l=k+'/lisanslar';os.makedirs(l)
shutil.copy(R+'/build/GPL-3.0.txt',l+'/ffmpeg-GPL-3.0.txt');shutil.copy(b+'/server/bin/LISANS.txt',l+'/ffmpeg.txt')
open(l+'/fontlar.txt','w',encoding='utf8').write('Fontlar SIL Open Font License ile dagitilir. Her fontun lisansi: media/fonts/licenses\nhttps://github.com/digituvacom/digituva-kurgu/tree/main/media/fonts/licenses\n')
shutil.copy(R+'/panel/THIRD_PARTY.md',l+'/panel.txt')
open(l+'/node.txt','w').write('Node.js 22.24.0 - MIT: https://github.com/nodejs/node/blob/v22.24.0/LICENSE\n')
subprocess.run(['makensis','-V2','-INPUTCHARSET','UTF8','-DOUT='+D+'/DigituvaKurgu-Setup.exe','-DSRC='+k,'-DAPP='+b,'setup.nsi'],cwd=R+'/build',check=True)
shutil.rmtree(k)
subprocess.run(['ls','-la',D])
