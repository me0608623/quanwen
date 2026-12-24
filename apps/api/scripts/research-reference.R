setwd(commandArgs(trailingOnly=TRUE)[1])
load.rows <- function(name) as.matrix(read.csv(paste0(name,".csv"),header=FALSE))
for (x in asplit(load.rows("power"),1)) {
  actual <- power.t.test(n=x[1],delta=x[2],strict=TRUE,tol=1e-9)$power
  minimum <- power.t.test(power=x[3],delta=x[2],strict=TRUE,tol=1e-9)$n
  stopifnot(abs(x[4]-actual)<5e-7, ceiling(minimum)==x[5])
}
data <- load.rows("data")
r <- cor(data)
n <- nrow(data)
p <- ncol(data)
values <- load.rows("metrics")[1,]
off <- function(m) sum(m[lower.tri(m)]^2)
kmo <- off(r)/(off(r)+off(cov2cor(solve(r))))
chi <- -(n-1-(2*p+5)/6)*log(det(r))
prob <- pchisq(chi,p*(p-1)/2,lower.tail=FALSE)
stopifnot(abs(kmo-values[1])<1e-8,abs(chi-values[2])<1e-8,abs(prob/values[3]-1)<1e-8)
stopifnot(max(abs(values[-(1:3)]-eigen(r,symmetric=TRUE)$values))<1e-8)
diag(r) <- 1-1/diag(solve(r))
for(i in 1:500){
  axes <- eigen(r,symmetric=TRUE)
  a <- axes$vectors[,1:2] %*% diag(sqrt(axes$values[1:2]))
  h <- rowSums(a^2)
  if(max(abs(diag(r)-h))<1e-10) break
  diag(r) <- h
}
# Columns are arbitrary up to sign and permutation.
ref <- abs(unclass(varimax(a,normalize=FALSE,eps=1e-12)$loadings))
got <- abs(load.rows("loadings"))
stopifnot(min(max(abs(ref-got)),max(abs(ref[,2:1]-got)))<1e-4)
sav <- foreign::read.spss("test.sav",use.value.labels=FALSE)
stopifnot(length(sav)==4,identical(as.numeric(sav$Q001),c(1,2,NA_real_)),
  identical(as.numeric(sav$Q002),c(0,10,NA_real_)),identical(as.numeric(sav$Q003R1C2),c(0,1,NA_real_)),
  "北部" %in% names(attr(sav$Q001,"value.labels")))
cat("R verified power, sample sizes, KMO, Bartlett, eigenvalues, rotated factors, SAV labels and missing values\n")

cases <- load.rows("data")
fit <- summary(lm(cases[,3] ~ cases[,1] + cases[,2]))
est <- c(fit$coefficients[,1],fit$r.squared,fit$adj.r.squared)
stopifnot(max(abs(est - c(load.rows("regression")))) < .00051)
reference <- lm(cases[,3] ~ cases[,1] + cases[,2])
vif <- 1 / (1 - cor(cases[,1],cases[,2])^2)
expected <- cbind(coef(summary(reference))[,2], confint(reference), c(0,vif,vif))
stopifnot(max(abs(expected-load.rows("diagnostics"))) < 0.00000051)
cat("R verified coefficient SE, 95% CI and VIF\n")
ci <- c(t.test(cases[,1])$conf.int,prop.test(20,40,correct=FALSE)$conf.int)
stopifnot(max(abs(ci-c(load.rows("intervals")))) < 1e-6)
cat("R verified regression, t and Wilson intervals\n")
strata <- load.rows("strata")
s <- strata[strata[,2]>=0,]
w <- ifelse(s[,1]==0,0.4/sum(s[,1]==0),0.6/sum(s[,1]==1))
adjusted <- c(nrow(s),mean(s[,2]),weighted.mean(s[,2],w),sum(w)^2/sum(w^2))
stopifnot(max(abs(adjusted-c(load.rows("adjusted"))))<0.00051)
items <- cases[,1:3]
alpha <- function(x) ncol(x)/(ncol(x)-1)*(1-sum(diag(cov(x)))/var(rowSums(x)))
rel <- c(alpha(items),sapply(1:3,function(i) cor(items[,i],rowSums(items[,-i]))),
  sapply(1:3,function(i) alpha(items[,-i])))
stopifnot(max(abs(rel-c(load.rows("reliability"))))<0.00051)
cat("R verified post-stratified mean, effective N, alpha, item-rest and leave-one-out diagnostics\n")
