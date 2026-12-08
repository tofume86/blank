import subprocess, glob, os, cv2
def render(pdf, pages, outdir, dpi=300):
    os.makedirs(outdir,exist_ok=True)
    files=[]
    for p in pages:
        f=glob.glob(f'{outdir}/p{p:02d}-*.png')
        if not f:
            subprocess.run(['pdftoppm','-r',str(dpi),'-gray','-png','-f',str(p),'-l',str(p),pdf,f'{outdir}/p{p:02d}'],capture_output=True,check=True)
            f=glob.glob(f'{outdir}/p{p:02d}-*.png')
        files.append(sorted(f)[0])
    return files
def img(path): return cv2.imread(path,0)
