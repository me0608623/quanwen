import sys
from pathlib import Path
import numpy as np
from scipy import stats

root = Path(sys.argv[1])
for n, d, goal, expected, minimum in np.loadtxt(root/'power.csv', delimiter=','):
    def power(size):
        df = 2*size-2
        crit = stats.t.ppf(.975, df)
        alt = stats.nct(df, d*np.sqrt(size/2))
        return alt.sf(crit) + alt.cdf(-crit)
    assert abs(power(n)-expected)<5e-7 and power(minimum-1)<goal<=power(minimum)
r = np.corrcoef(np.loadtxt(root/'data.csv',delimiter=',').T)
kmo, chi, prob, *eig = np.loadtxt(root/'metrics.csv',delimiter=',')
prec = np.linalg.inv(r)
partial = prec / np.sqrt(np.outer(prec.diagonal(),prec.diagonal()))
def ss(x):
    return np.sum(np.tril(x,-1)**2)
assert abs(ss(r)/(ss(r)+ss(partial))-kmo)<1e-8
np.testing.assert_allclose(np.linalg.eigvalsh(r)[::-1], eig, rtol=1e-8)
assert abs(chi+(119-17/6)*np.linalg.slogdet(r)[1])<1e-8
assert abs(stats.chi2.sf(chi,15)/prob-1)<1e-8
print("SciPy verified noncentral t, KMO, eigenvalues and Bartlett")
