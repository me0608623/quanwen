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

cases = np.loadtxt(root/'data.csv', delimiter=',')
design = np.column_stack((np.ones(len(cases)), cases[:, :2]))
y = cases[:, 2]
b = np.linalg.lstsq(design, y, rcond=None)[0]
r2 = 1 - np.sum((y-design @ b)**2)/np.sum((y-y.mean())**2)
adj = 1 - (1-r2)*(len(y)-1)/(len(y)-3)
np.testing.assert_allclose([*b,r2,adj], np.loadtxt(root/'regression.csv', delimiter=','), atol=.00051)
v = cases[:, 0]
ci = stats.t.interval(.95, len(v)-1, loc=v.mean(), scale=stats.sem(v))
wi = stats.binomtest(20,40).proportion_ci(.95,method='wilson')
np.testing.assert_allclose([*ci, *wi], np.loadtxt(root/'intervals.csv',delimiter=','),atol=1.e-6)
print('Python verified regression, t and Wilson intervals')

strata = np.loadtxt(root/'strata.csv',delimiter=',')
group, scores = strata[strata[:,1]>=0].T
w = np.where(group==0,0.4/np.sum(group==0),0.6/np.sum(group==1))
np.testing.assert_allclose([len(group),scores.mean(),np.average(scores,weights=w),w.sum()**2/(w@w)],
    np.loadtxt(root/'adjusted.csv',delimiter=','),atol=.00051)
items = cases[:,:3]
def alpha(x):
    k = x.shape[1]
    return k/(k-1)*(1-np.var(x,axis=0).sum()/np.var(x.sum(axis=1)))
reduced = [np.delete(items,i,axis=1) for i in range(3)]
ref = [alpha(items)]+[np.corrcoef(items[:,i],x.sum(axis=1))[0,1] for i,x in enumerate(reduced)]+[alpha(x) for x in reduced]
np.testing.assert_allclose(ref,np.loadtxt(root/'reliability.csv',delimiter=','),atol=.00051)
print("Python verified post-stratification, effective N and reliability")
