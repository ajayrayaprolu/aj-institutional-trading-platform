#!/usr/bin/env python3
"""AJ AlgoHomes cross-platform deployment menu and engine."""
from __future__ import annotations
import atexit, base64, csv, datetime as dt, json, os, platform, re, shutil, subprocess, sys, tarfile, tempfile, urllib.request, zipfile, io, stat, socket, secrets, ssl, inspect, time, shlex
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

KIT_VERSION = "6.0-R14-LINUX-SERVER-DIAGNOSTICS-PRESTART-VALIDATION"
DEPLOYMENT_TARGET = "linux"
_EMBEDDED_SUPPORT_ZIP_B64 = (
    'UEsDBBQAAAAIADhkhl0aw3/BZBYAAH1FAAAPAAAAR2VuZXJhdGUtVExTLnB51Vt5c9tGsv+fn2IWcT0BCQnSsqN1lFVSjKJsnCi2'
    'ylL2eJIeCgSGJCwQQHBYolX67vvrnhkcvCRXktp6TkokBzM9PT19d+OzvwyrIh9OomQokw8iW5bzNHnRsyzrLE8/REWUJqLMq6KU'
    'ofjx4uLsXAQyL6NpFPilLMQ0zcX4JzGOZ+mP6UIWbq93Vk3iKBDfvzkXiY8hURVSnMpyrxAnSZAvs1KU8zytZnNxGyUDP1hIYRPo'
    'weh5X0TJJK2SUFwcnw1fjRy3d5oGfjzM8ugDNmxB9EUm80GUFKUfx35JeMY0VRyPhQ8AjLSI8D8OMJciqPJcJmXvn1ESpreFOFWT'
    '00VWlTIXF/qM79K0FEWZ5thhSg/kXYbjAE6QJgUAMPBfx8euGDcbRoVIsC7jo8fLmmJAKsXmuQjlhygg8oCwvWmeLoTnTauyyqXn'
    'iWiRpTkBBgw+SdEzQ/ks8/NC9sXEL+TBS9An88Mwl0XRF++LNOmLFN8yv5zH0aQvinlVRjE+0+BGlvisJlmeBjy9WOJPKRfZNIoB'
    'sMpjLHFz+VslC0z9GPGDXq8XyqnIq8QOFmFffP75zS2wKJzDnsA/3ENS2tblxen5tbDEF60d3Dgqyn0siqNE2pdFmdt3DjPIHd0B'
    'Hlw7fTGNq2J+BGpLhwG21tOeG5f1RTCXwQ2vamGkUZ3iQr00k0lRxLZGc8o8dATiuODqKE8TdyaB9/gn7+3ZyZvz81PvbHzxo+UI'
    '7KOI5t7Oo2BuWxqSK+/kjseWwj6aqq3UrvQvl7jURI1qVHIRgGeikPgXJ7Jz6/jwCtI1y/2F+AE0L67+HpVXEMMriOFVG4G+2DD5'
    'LSbgBANw8sHLT1qyNtlpEMdRNBu5Z/i0a5wdNyo8Yg27Nbt11HoiP8z9CMJ5vgT7L07uItBc7y1ufSUkTBpXvFaSK3B0ppGRS3zV'
    'K/oktwltky9dy1w3kGGx8+ZpUdr05xDymjti8I2YpGmscJzj8umZi0dRZjtunN7KHJ+5GrDc5gYx90hYDJSWWITCHHwTFrcRCGG5'
    'zSNn87M2HTVViFd5DMi3iJwBr1qE3Sjz9Fd77qxCiDIivFF82FcNxGmaTfzgpjUSJTeKJgxC3gUSOvYfflzJkzxP8zXcfvDjggRd'
    '0VPdg3er6O8t/GAOAfYCHyzgkbI/7DAGE/pNmkgFFvpsXNyIiZySymS9FyUz1riwC7WC1FAHt1Eovyb1SSpzAc7xoWpxu9CK+jaI'
    'RfTGDeMJFiI1CHRLXGRRekX0UYq/ieejUeuIq/w3tU4NEi3LxdtHRUG4EiGTD34chYfiXu/yoNlD67urRGm8lspvA1uQqZlIQ0so'
    'fqxKxRZT803X2BzXgMiGjSsY4DwqIxgLa11ddvTvxRynkIk/gYiLSY6tAF3ZPZIoki6DAixmXpA5KmlNYFAhW0YWIAIPinG4iBLo'
    '8JzuRPgZ9DKosgkLPykgTcTKCeAYdIxE8xYk8Tkdr02nJL39Vlz+e5hcHwrLWZVNwwEaOjECqUsLCFhL/iOLjqStqRratHPJbe+A'
    '9E8oA7JOUD/fyyxOlwsy6LD2WSbDr7V/ox0Hpaxg9KfRDGY6NAojK3Durk3ICP9iLuOtVqOZ0agddhiKXcc5o1XntIrQ0fcEzyYV'
    '2mpvuTK+/bbEiV2EMQej597k4CWOp5wNFz9kEqShtMkqG/kDq6TxBwil4+qnVlVOB68sDIC+POAXQRRpuEWAWy4BNd/b2+s9Y5U0'
    'Dmjns1xOJZyyQOLp3jmuAc9pD/y8vJB3pXtCG0BGrw8Pf7344ZX7d1meg2mSmX15nCYfMBVPfoA79R1jrJ/ted7xybsLz9tznN4z'
    'nD8po3JJQM8l3EB8d88wMYAijl0tIa/1LMDDJsfKWQRPPsvMzN3r6wEASOStXW/r9HDXdgPGfV28Tt6l0Go7oH1XRXGppgFe55Yd'
    'R9yDrv/D98U8Bp4TA9gR5bUOpkqtMCF7ZA5gYJ+djs8vTv71+uL47fcnvYfeMzhQp+AOovv6UmsPjp26iC/EnrXXgw3jTZ+R+Tov'
    '/bwcnCmnTQzIwSC7IOyfUrjz/PUZnK5DxckMcE99f7F/1UZ6D6bkHzKfiHdVMgakf/rAFACK4mKeV2IwzmcVCegpji4Mxj2WHftZ'
    'UkEqBvI34ASCqFM+399/IR7qM2cuidExGLL3AOtRBvOVieBHcHMW+wFY1vAMFI2RBMW/isnDjWLBrN0Rg+cHsdwmCZCcKibmXnV6'
    'M3jm1uBNCqKSvSNdNzi5A3ewlKSIKVj/fbfMQBz1VCEFm0JGFEMay+t+x0Vb/Rf4GcccaVVCcWuHuoSktZQ7yKsQdZW7QHAbLRXK'
    '0o9IFmw9qShDmeek8poBgKcBi+x8W+2yGdccIKaAI8PGDOxQhL88VZdpoIccmihULwfP9+EgXG+wnxttVNuGPx4krlpHdqm0h639'
    'VDhSeoAd1b6ofdY+7951r/ow2xH4rDgiH8upnazjXBJ2vgjThQ85o0A47Ea8mC9i6U/5OLBcUI/k3kh8LkUhYxkQ7hSX8xa100XT'
    'w4jMORNjKCw4C1hk0Vdi0DJayAHN4pEyLjrr3MUN/tqIUyGrheYpiBkctPSmHenF1Qx7eJ6KbT3PtnJJ119NEBJd/p8/+DgafOUO'
    'rpnBLUUn4xsYLiG/nVmr8cmVR6KIBvgUhdphFJQuhdk3clnYlzTvGhyho8tdQUETedoGJgYurx2Si+7ya0cbTt/DNn3joAIHQ9Gh'
    'mFr3dO6HAeM7IAIPAn+A+W4mF1rX7JrK03gbtcfWDXAtu8HSBDbgNUTthNjqAC7fWQFnm5jJWHsz2Pa7SGVplsZVwRfhG7v7cvQV'
    'f4H5U59QHIUZwQb0NS/8wxejv+7zcDH397884K+hv+SpLw6+HFkrOsyic0Gl4Ln2Q/DboVWdQUKXR8FQ7wnW8PjNEekBun18WFqa'
    'ldM9Xt8FdhCakFZC0UcBHAwyuRExdUAeORb3j8eHF+9+PWGcm/nA59fCn8lmHkbIrz+PZkk/eHdKn7s2JJQhnj/LpfJDppHMj+Z+'
    'Mbe03ir8xPtAER2x+KVtvT47tOj+PIRI4EXSBo6QCOuEBQE/BB9/wbkyZmf+Ao7WDH1tIAKU1bfc97DbdrOBtnp3W/iMhgbkmwXJ'
    '1DJT3VscXHpkSezd1PthfHp+cpWsUyyMZhEUL1HKJxtFJDwhr2guc/ICrhIAR+Atw5/NWqWmKGK6SjQFx3H5Bqfle6cT4tqvEl/H'
    'VMsufbFBFPYRBFYyv0qMDYXKPOpY7aDIN1LCxQNFgC0CUctBh/v3Ry9frYhHh7038HaRb+VrzR4rGNSiaFCJkhVYxP9rgnM8Vni2'
    'pazX4tfjccBWCHSP/NhawdJAqUX5q7+uSjluUPs3tAK/HI1/J0mi1VEwX6ShPUoPRiPna7E60k51vD1fyXOQm2Q0XFq4zP+U40lK'
    'q5WLeTTx0bgkym2Yar/h5I6TsxznqpQvmWCStE6yFzaeGXTYsaFD6OHhVk2/HmvLmAzPsnDhp5bYY0EJkLzU+Se4VdVdOyjm6NVT'
    '5ryTz7M4z887DnEluRzCDrVz+ZazShoZghiA08DcaqWCXBviTTldqLcwJQbQcJkX6KzW6ODlyzVGpF9tDJxOAth5fJsqo3TkYPV8'
    'W8B0XMLvlXdVZDKgdS0HKwxV6H1KFKcLgXeqcwUbPcHNrHMcR5RyAEDwXBKnfsi39MewSuckytitlWzE+fiNco+hHld8V3ZetUUh'
    '5aLZaiWDuSl5SZO/Xkt9Pj0TSRsrSfLCpPD4mlq53Q14qCQR52K41kH5fUInSqYpr+xzkhLRzTKDpVBzzt8e/+ydX7w7Gf+ySYEI'
    'hCoY2ZlM1NWtNkUDLtxw/o9sCWURCYEHXLFUWSSdMiEbTO63fY9dHpw6Bc0ppfu7y5fXl6PrxgHVR3xo+2rRzozRE9FLUkZjPBzj'
    'H5AL0jzUJRPaXGHfSpD7ydLeeO93zlqKeuusbt56+7Q6md0QAod2/rBL0XdRkCz7QuOu9KLQqOCC9vpiTztGUPUytAkHB3cmflW1'
    'x26RU2SYqhLfqbILSp5da4NktgqkBhklkaS71jfdJKTpBKFt4mmRaZ3bbgWXEqos/rRA878ZRtEKEv4Vb7Vt2pbdAtRGNjIgnG6t'
    'akNZoFOS1gXoJhte16/7LHivz2qExL3Z46FlM3coO+aAVe3WxfP/ZQzuvx+oCNwoiqe7KZ9pO6rlKKyz8aq4T7HTJK1vxRVvKIvB'
    'mXpoI3UySFsLHB1n8GrEfCsTmR9yKkjQ9rTC54QzVUoErpSiB8I34jx/GgRVFsnQbdnsdCIb06I+WhmqNU7kBe4EnqRtWyOX/wP1'
    'Xo2cNQbZZms2Z74ujs/4aADVQRU+qCJBfWDgIJlnwq+bqgUdfXz8y4m4lROV6ZqTV5XMWFtPcylr6LqC162RFZWfBJLlmXoWgHCN'
    '7zRKAGojHYI4LaTddtTCdK1ows5aMyfQN746TY+3nVNlCWn9Y9TjjdulE9IxivEMh7XPm5mOF9DVXd9Ro9Ld1M/WccbYAO6I1VVB'
    'GgoeHq7laNdRN/jpOlSTleTeFrIw6hwh1QWiCWeKxZxL7ELvXy/Km2q7BluX1qFZWsLnrqC81pwBevYJfO1kb3OqH1vdjgQ4NDb3'
    'vAPe01nksUt7hOTthDKVSmNJiVPQuEZBcnKe1Um3rWGdo71gQbUDffrA0J+xTpOYDz8YYMck9GNYYvU749IYWHZQSywH1fOyzKyt'
    'OX4sTNIE0X4pc9J4HzQ0fwZJH5SpSjcM2DGwtINw3Uj0YwZ45VSuSsgg8BpQBcIsvd4aobXWbr7lGBivx62yDIa4gkIqUz2kWdBI'
    'QzZODbnn8Ij6lCdg7wWAYCenVRzzAx0xmXFy+0yydE3MeX6n9YCGafq2RpitrBRGoarz5mlYBZLbIuRdpjLxHeRYrltotTmJkvre'
    '7sxvN7FbL1LUeCRb3NstsLujdsJfx+w1mk8N2LfDH4062bAaOv38NODBHHE2xcrWfVpQkFhFoe08HOpfM/5lrR7gaVtu8uq7XuXW'
    'wtK2cH9bFkHFy73VpNZfVpNaG5oI1mOjtp0jA1NUWcYBBzWImI4R4kdlYkhLtZsE/vv+JvtgaRpvynOttvydvj0en47Pzr4fX5ic'
    'Z3u+O08X1MvgkEKxxj/VnazsZ5sG1e6WTz39rR9QKFVjSgAxxE0i7aBeD6pCSztH8htWd/s03Xfq02ZLUBwOh34WuTN4udXEha0a'
    '5jJLi6HBu/mSS3AztPkwplwYJW3n0g9lXhzdWwhp88F4JomTiAaDmgiDpk3Gemi4kb3qFcTwkxLQNn7DuwBPp1V59GLkkKObrzYO'
    'Mi44HLWwupQFs/MGul8U0PYUCql56h7VKPC+vF6ZiplUG7BtX7U9se1SMCh5oZaTuBCTWU242uriuzt4icClms3IpLsfo8yiuJsD'
    '41XzwJBXfMA/EAtw/GIBB/9Tcdhgg9IqVtaHkhulMj7pFDog8uOm9drIOzavL8bPgzksZdsG6aFVdtZQGN2mR8CkNrdyLx/g0tI9'
    'a55Z4GE6eYB/EmuabRr+fL6vGbRfn5lnWrcTix9Mu1TWjmeQZktyBNLJextLpyvb61Zq93+jjLpjbA2aAX7sAvxIThT5arAMtqHs'
    '2n1vURCqWKK7b+ukTa2l8lmcTuxG5TibHeQawFN85JptDD8YmmoH2Wy23S1eIeN+02hcXI5w9wRhQ9JMcw5ZLH+9z36r1X1aD2Wd'
    '9Gml9bZk9Ngutl5SqOPnXPpwhigi4FCZhI398ESWm5AwUQHMEZ9YRQFplQesIBZ+UukSm7J5yjTyb25V5eiES8cyntIjoNoNDDiq'
    'QEhPk+DmEUdq/9/8IjvYqt4R53Wea21FRnwVcjtGIqBJHbn4AaU5KNa4NjZOJSIbTx1H/wJnN5GIztx1A5L6BYTgNjwiDGvh0PRr'
    'u/uNg2uzx/EFEGncfqe/cULbBe40ZX5aALAuI11mNCGAKp12I4Czk1/azDqk0zDlXXFM/ibPrkUuTmcqSuhyXBRTC6FptuxIlqLR'
    'tsPXMYOzPUm9mg7SCYjal3Ub9OAMyVtYltIvbqi120fIWg+qUz0ujJKaWGPTDA1H9W5Zd1eDSSilSCjwmzm+gq7pyG3NlBtTvdcR'
    '7K4KgbuuL7l81qaUOtX9zL1Sm6N59cY1bYhn9Mu0KWcuuNbz9SO7kVKTatJe4VzG2ZF1cgdUWIDZawdDvT4z7yXVjVmqVJfm0SxK'
    'rG27UBKPYm059au4PLJcy+wx/qmbuMCNA26aL7fCMmmAGlgDi1KGEGQoOW6BLgl9NX0bMJ0s2AiOuxQHhQQ9fb6+MIw4HRu33hKL'
    'kiCuQhUd8fta3Zrl1o0XaUiaB3Ee1dyP4ChWJVeB1ZsZpPyYlUkN1KipOZvSKBrjdnM/NmhuabJk7JqcmbhN85spvLmtGLKRGpic'
    '9SDwgZTKRx9ZrKE9zJC70DHZO0pkxxD7cDmYUc6Xqdm8hJawqWpcOt3RsKFtUeNKxf3MZTYnjAvN3NwwBQlwO2/Q6GDs8tp0s6ac'
    'i+sEX75Lo3Bq7zKoiapQZSHTMF7XE13VUWBI4gV+5z2krdHtZn27gcKcK0fYSsWE+s4MWTbcXdtB+VP7FB9pPHly8Wd3v+Ba3qBb'
    '27u8e1rpznf1GreATgal+xbX7+rl13Xhjif+jqodL1vzT32XhY9ad7QQP8FHrcvBrMXaasRQwBiUDSU+hQ4X+Xj2J1T4tPewxjeU'
    '5ltQ9zm4x/72yL1/3t//8sXDM8f+9vBSMdN183VwfT/qHzx/ME+cb2nelfvUyc7nlq7sOk+i1Wv15tOqTja2apUOn7GNrgsLipSh'
    'DKgxm/1esrv1K7PcgzJgQUS8R7LZ19WMqcw1vJY0kr+Mj9p/rg1mUSFsvaM3bk2vQWvVwmcx1+B8EQAlBIj5AJEJhF8xDoQkvSFv'
    'voa58Omln/pVZNpPaVKaUbDD4vbW+VBZFRJtuzXK9kR5RmuvJ7ZbZ9c6w7svrxonn2S5rs+32sDW5YEQWcXjcC1d4LLtNlL7mD4d'
    'd03+WgEteyzTua2Otrtrob+K50Y6/IkZRX7tg8zZp1Thdyfi4dD/boidND3TnwBSZ0WNcL/eyFm7fPZ4O8EMj+x+i3JLMfr0vJs7'
    'Nm9btN6klIusXKr+Mp1pRXTRUh3aJ6dOIEkRNEASt1EKhBjNiGfTgUdCRWUbbdCjRAPb2jD3NwPjGybfPfXN8yudXFbRnQSLiIvw'
    'Uamh1b5TOoGzIsHEUDgy5NcshP8e+IXS3AQuSI+owo22kSZsJWyYub0nNnTUFxvLmR8s6/obXNnuxsTSrZ3b/RR6qeG1VSyGbdg7'
    'TPO0DajLNSsPiuWCWrXsDVamPbNK1Kzf1QUxtY5VN1cuF+mH1h0h5tFHZUZSTsh9a/8H2C/qtbM0D2pNCxJ1Fa9S9PqNPW8a+6Rj'
    'KIeAIDzK2p32rNF1p7163iiQbV3YTfe1EVjots5uTXYnSaml+tp5gmfFAzuRVX7AFmw/GeNmP/19Dd9PAqcRkvz6mnUwstbAdXID'
    '7ZDMSPgQLhtiQ9YRcDqifKnqdAV3gBtzlUcLH0+UKGOmEdjHshHtHTl/ITj0YqCkKlTAzjmKtZQC3QELm+exYfY8yi94njbOKtnQ'
    '+w9QSwMEFAAAAAgAOGSGXUnlSR1ABAAAswoAACAAAABJbnN0YWxsLUxpbnV4LVN5c3RlbWQtU2VydmljZS5wea1W227bRhB911dM'
    'Ni8kQJNOrbaADT44tto4DSRBlo0WaUBQ5Npcm9xl9yJbKPrvneFFlhWqSIHoQaRmzpyZndvq7ZvIGR2thIy4XEO9sYWSJyPG2JU0'
    'Ni3LyNV5ajnYgsP5R6i1yl1mhZJgNsbyKgcnhQ1h4SSkBlKQSldpCc5wfQbG5QqEASHX6pHncKd0ZwdZkcp7bkJ0NRJVrbQFZQKo'
    'U1uUYhWAKZwVJT7dCp1m3KASTQN4MEqO7rSqwOkSoWGdasOh40CZqUthR4/CJlopG3eM4RyfXpLciZIniR9qblS55p5P9lzaUQPu'
    'rXqhuMMDWXIc1mVqMf4qxLxoa54E0rFSSPfM/FPQqcAgrpuzTZ6F9dgnUoGS5SZkPhEpE95zy53IPT+Oj4dshrNoC0yhybSobZdJ'
    '02b2qeASJOc5z8kHyeI2b+FTITKMj0St9+YY+GvIbV8mzf9yQrdksq72uFBCcpXzfQWKUOPWe3K3fnGNxoDFb14RPhTFFOXhg4Ef'
    'xpDKvLGonLGw4phFmJ8vP4QvfG49ROHW+yb4ikXD9mjbWcj7ppX75sX8rkXGiRh/U4n5tgcilj6k5b0qVIV92iN7GOsj6QUhfxbG'
    'Gm+wGa5b6y0YKmEMBkOOqcgxNgcOoNBKUpN47OZ6smA+pcxY7bWt03QO4nHg4q1XzdM8sfzZep2mmUfNUZtxjyXJ+ccEuW6vLiYJ'
    'kSYJC8ijfwDz62J2M9+CDlKez+fJYjZbEpIipIT5+5zT2eUkeX81TS6vFj3w1ThSK/QD6B92dnObUC0HKdx6Z5aRQ3L7pPRjM+dx'
    'W0YqHdcsYuFOQY+0k1ZUHMU5OlObCmM46qxDWjJthXfoQmGaJ5Z4BPjpdDGBw1KlufFewXdK4zcGqzR75DKPhbQ9sq12p0hohbHg'
    '5Pj4ne+fQWFtbb4GN+IOOh6fEBLXobSDzL2mw//47ueTLhg8XMMEb2JAmmY6dy2VFvdCsgAY81/tvMbqNIqwPWlO+43b+/3cW37B'
    'ytJKpiERErypkjwgV1366DMwKQV2Qw4flsv5NdSqFNkG1kJhr+Olc7o/uO24Y6vC8mLeHgMX7hmkpeVa0qAtPxENBg/IS/dXIVbC'
    'tjuOIhjouUk7iNQQ8Xy2WMZUEBbcfa34uyvcP3/KXd3784vfJtPL5DXmuzo8TPYWlgXfvajx9XkDeMXnZptWLAsmK9z30ai7sJsy'
    '7x1svpj9/sd/6G+vlpNO3TfeHuKXxWy6fMnNDupb4+4cNyu7ql9f7yxCUTSwthkOCarCJ421b2eSskZ3Zv/3IsSF4H2mqzBg3W3B'
    'AnZU4dfxT+Nxu3qQww9YxG0WdZ3YPQedfgmygmeP8VI7fshVa55ZcpanvFLySHNaJv/bmst0VXJ8+R6h4Eqlkf8mtlrT2un/MeLw'
    '0lpozOl9qBi9ybVNrTOn7b+ZrXuyRfEB038BUEsDBBQAAAAIADhkhl2LYG3ELgMAAM4FAAAJAAAAUkVBRE1FLm1kdVTbbtw2EH3X'
    'Vwzgt0LSpkiQh6IosLHd2klgLLzb5tGiyNkVY4pkyKHXQlEgH5Ev7Jd0SMlZp4Bf9sK5n3NmzmD9Htbm4K7ciBEu0Bs3jWgJPmiC'
    't+0r+PfrN7j9uarOzp5ZqwY+aavcMf4CIVnobpNt1u+bTXAqSdLONrNz2wvqWnb/qG16XH3aflwC/ESDs6/hxUA/cVy1GxA2xRVc'
    'kANGCoJcABx7VBFo0BHwUUiCmLx3gUCwm37AFq6JLewuKfthJYV1VkthoNu6FCQ2G0E55Up8FozAkBFoP8cO9rmAkAOoExzCKhDe'
    'G41zNm8Esd/YRI9S77UELmVjfhJ5DCCX/SCiQUmoQNtIwphibOH3gHGAPzRdpb4qeeUcFktrkcfAU0YOzz39kG9wkawYsXR2arQa'
    'nULgRPiAYQKLx2fGttBYqICr3W6zBR/c4wTuaDHEQfuCt0KVu+Ea3UDkY1OcGsuJO4YUZSLRG4SAEhnpyNXMVHXn683dzeXu7t31'
    'zcXd9vL2r+vzyxnL3fkG3rx53cI7lCJFhL022EjhRa+Npil3wTNHTsUkQY8VM9WoNPpSZ0EyWR/0A0ceTmhieIqtWaSQcgqR2NvS'
    'PELVxaQcNLZ7csyhTNkTRwEFz7nKxtWvXqvfVn/ziLUcldGWv4+q5kpU79U/rMcMzzINGB0JrbYH5kzeI3HiDD0Lkrl15oG7pCG4'
    'dBie8lukFUnfZcqqH9/elkcYiyJVbkyzbJmXnH9zfdHmD3hVMwr3lp8XyupqTIa0Z5SWh5Im2YCmMDg3yYYiKJtFAUJK9NmYJYVh'
    '1Da7ztpYtroMuvyGjTti2A5oTA1/rs9rkBgoS57D6u8VWDY0wzr3UERTGb1HOUnur2cx521jdEahWejoBe8yLg3LQdhMbD8VsmeN'
    'ZoT23xlzYdGvO0S+KF1r+MeqFwy+VflPd3qdJftTE0m5RC8bMYTZWN04YKKtEsZZ1hxfmiLTmc8vSQeGCF46R3zSylmY7xIvUMVq'
    'DHhgJcQsNHaV90WaLp8HPkJmAnEQWcYlzogMAaO4nKy88cGN5cBV/zttvCC8VRzj8jF7vt3/AVBLAwQUAAAACAA4ZIZdggAWAdQB'
    'AAAaAwAAHAAAAGFqYWxnb2hvbWVzLnNlcnZpY2UudGVtcGxhdGV1Uk1v4jAQvftXWNpzQrvtaqWVfAgkC3SlJEoCPVTIMmGgZh07'
    'sh1o/v1OQECRuooUzcx7ns/3ttDSr0gMrray9dJoFr3QuXZe+m5whaKVFRupdzRXwm+NbWhAc2s2XT3gtOi0lw2QaOvBMg3+aOzf'
    'wGglNYRe2B148iq0d//ByFsJ9iBrWJGqb4E52bQKyMJhNs6jF14mxXI+SfgCDc7J1JquvUemRbbIEXrF7NhoLC3U3tj+zIrynBdZ'
    'ViEh0QdpjW5Ae5ZmccKTdMna6yx3eJ4VFXt6eHi8i46jyZ8kjfksKyv2+P1n+IDfPSWPqtm58qnEeJ7yeI6d/xp1zo6UqYUaubXU'
    'n/2rewNOxtnF3+cKv6UCFozA1yOxF2pn3k0DDu0Q9IEkH1CXuFt/7mGx5ENDnFPbaRoE2gQ48B4XRLXZAHUDNbjtINw7UsApyowO'
    'tkKqzsIlVELNfpBvtHoHenszmB89xTY3js6qKi9pa6ynz89PIZ1aPD7Fm/fU4ytljsEJHNi0Fq1YSyV9H5KoWUucbnIJSXBsEuU8'
    'TaphifHl3OTK6Mem04M0S/BfU1OTwjG38oAr22E+bztAxQ36FkqtTsKEzbhnTae8DDoU3UWX/wBQSwECFAMUAAAACAA4ZIZdGsN/'
    'wWQWAAB9RQAADwAAAAAAAAAAAAAAgAEAAAAAR2VuZXJhdGUtVExTLnB5UEsBAhQDFAAAAAgAOGSGXUnlSR1ABAAAswoAACAAAAAA'
    'AAAAAAAAAIABkRYAAEluc3RhbGwtTGludXgtU3lzdGVtZC1TZXJ2aWNlLnB5UEsBAhQDFAAAAAgAOGSGXYtgbcQuAwAAzgUAAAkA'
    'AAAAAAAAAAAAAIABDxsAAFJFQURNRS5tZFBLAQIUAxQAAAAIADhkhl2CABYB1AEAABoDAAAcAAAAAAAAAAAAAACAAWQeAABhamFs'
    'Z29ob21lcy5zZXJ2aWNlLnRlbXBsYXRlUEsFBgAAAAAEAAQADAEAAHIgAAAAAA=='
)
DEFAULT_REPOSITORY = "https://github.com/ajayrayaprolu/aj-institutional-trading-platform.git"
BRANCH = "main"
DEFAULT_LINUX = Path("/usr/AjAlgoHomes")
# The current production lifecycle is consolidated in ajalgohomes.js.
# start-production.js remains an optional legacy entry point.
REQUIRED = ("package.json", "package-lock.json", "ajalgohomes.js", "proxy-server.js", "server/index.js")
KIT_ROOT = Path(__file__).resolve().parent
KIT_SUPPORT_ROOT = None
_SUPPORT_TEMP_ROOT = None

def _prepare_support_bundle(destination: Path) -> Path:
    """Extract embedded helper assets beneath the selected installation directory."""
    global _SUPPORT_TEMP_ROOT, KIT_SUPPORT_ROOT
    destination = Path(destination).resolve()
    destination.mkdir(parents=True, exist_ok=True)
    target = destination / (".ajalgohomes-deployment-support-" + dt.datetime.now().strftime("%Y%m%d-%H%M%S-%f"))
    target.mkdir(parents=True, exist_ok=False)
    try:
        embedded = base64.b64decode(_EMBEDDED_SUPPORT_ZIP_B64, validate=True)
        with zipfile.ZipFile(io.BytesIO(embedded), "r") as archive:
            for info in archive.infolist():
                rel = Path(info.filename)
                if rel.is_absolute() or ".." in rel.parts:
                    raise RuntimeError("Deployment support bundle contains an unsafe path.")
            archive.extractall(target)
    except Exception:
        shutil.rmtree(target, ignore_errors=True)
        raise
    _SUPPORT_TEMP_ROOT = target
    KIT_SUPPORT_ROOT = target
    atexit.register(shutil.rmtree, target, ignore_errors=True)
    return target

def kit_file(relative: str) -> Path:
    """Resolve a helper from the flat kit or destination-local support assets."""
    direct = KIT_ROOT / relative
    if direct.is_file():
        return direct
    if KIT_SUPPORT_ROOT is None:
        raise RuntimeError(f"Deployment support asset was requested before the selected installation directory was prepared: {relative}")
    return KIT_SUPPORT_ROOT / relative


def stage_hostname_tls_generator(host: str, work_root: Path) -> Path:
    """Stage the TLS helper; its CA filenames are derived from the selected hostname."""
    source = kit_file("Generate-TLS.py")
    if not source.is_file():
        raise RuntimeError(f"TLS generator is missing from the deployment kit: {source}")
    text = source.read_text(encoding="utf-8-sig")
    required = ('f"{slug}-local-root-ca-key.pem"', 'f"{slug}-local-root-ca.pem"', '"--aliases"')
    missing = [marker for marker in required if marker not in text]
    if missing:
        raise RuntimeError("TLS generator does not implement domain-specific CA and SAN aliases: " + ", ".join(missing))
    staged = work_root / "Generate-TLS-hostname.py"
    staged.write_text(text, encoding="utf-8")
    return staged

def stamp():
    return dt.datetime.now().astimezone().strftime("%Y%m%d-%H%M%S")

def _configure_linux_proxy_runtime(proxy_path: Path) -> None:
    # Make Linux proxy bind failures fatal and keep proxy diagnostics separate.

    # A handled listen error (notably EADDRINUSE) previously left the Node child
    # alive without owning TCP/443. The controller then timed out while its
    if not sys.platform.startswith("linux"):
        return
    text = proxy_path.read_text(encoding="utf-8-sig")
    old = 'server.on("error", error => console.error("[PROXY SERVER ERROR]", error.message));'
    new = '''server.on("error", error => {
    console.error("[PROXY SERVER ERROR]", error.code || error.message);
    // Do not leave a detached proxy process alive after a failed bind/listen.
    // The launcher can then distinguish its own listener from another service.
    process.exitCode = 1;
    setImmediate(() => process.exit(1));
});'''
    if old in text:
        text = text.replace(old, new, 1)
    elif new not in text:
        raise RuntimeError(
            "Unsupported proxy-server.js: could not locate the HTTPS server error handler. "
            "No proxy runtime file was modified."
        )
    proxy_path.write_text(text, encoding="utf-8")
    try:
        proxy_path.chmod(0o644)
    except OSError:
        pass


def _prepare_linux_https_proxy_runtime(node_runtime: str) -> str:
    # Install a dedicated, least-scope Node executable for the TCP/443 proxy.

    # CAP_NET_BIND_SERVICE is applied only to this AJ-specific Node copy, never
    # to /usr/bin/node. The application/backend remains on the ordinary runtime.
    if not sys.platform.startswith("linux"):
        raise RuntimeError("The privileged HTTPS proxy runtime is Linux-only.")
    sudo = shutil.which("sudo")
    if not sudo:
        raise RuntimeError("sudo is required to prepare the dedicated AJ HTTPS proxy runtime.")

    setcap = shutil.which("setcap")
    getcap = shutil.which("getcap")
    if not setcap or not getcap:
        print("[HTTPS 443] Installing libcap2-bin for the scoped TCP/443 capability.", flush=True)
        install = subprocess.run(
            [sudo, "apt-get", "install", "-y", "--no-upgrade", "libcap2-bin"],
            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
        )
        if install.stdout:
            print(install.stdout, end="" if install.stdout.endswith("\n") else "\n", flush=True)
        if install.returncode:
            raise RuntimeError(
                "Could not install libcap2-bin, so the AJ proxy cannot be granted the narrow permission "
                "to bind TCP 443. No system-wide port setting or global Node capability was changed."
            )
        setcap = shutil.which("setcap")
        getcap = shutil.which("getcap")
    if not setcap or not getcap:
        raise RuntimeError("libcap2-bin installation completed but setcap/getcap are still unavailable.")

    runtime_dir = Path("/usr/local/lib/aj-algohomes-runtime")
    proxy_node = runtime_dir / "https-proxy-node"
    # Only the deploying user's primary group can execute this capability-
    # bearing copy; other local users cannot invoke it by default.
    proxy_group = str(os.getgid())
    run([sudo, "install", "-d", "-o", "root", "-g", proxy_group, "-m", "0750", str(runtime_dir)], show_command=False)
    run([sudo, "install", "-o", "root", "-g", proxy_group, "-m", "0750", str(Path(node_runtime).resolve()), str(proxy_node)], show_command=False)
    run([sudo, setcap, "cap_net_bind_service=+ep", str(proxy_node)], show_command=False)

    cap_check = subprocess.run([getcap, "-n", str(proxy_node)], text=True, capture_output=True, timeout=10)
    if cap_check.returncode != 0 or not re.search(r"cap_net_bind_service=ep\b", cap_check.stdout):
        raise RuntimeError(
            "The dedicated AJ proxy Node executable does not show cap_net_bind_service=ep. "
            "The filesystem may not support Linux file capabilities (xattrs); TCP 443 startup was not attempted."
        )
    st = proxy_node.stat()
    if st.st_uid != 0 or st.st_gid != os.getgid() or (st.st_mode & 0o027):
        raise RuntimeError("The dedicated AJ proxy runtime is not root-owned and restricted to the deploying user's primary group.")

    version = subprocess.run(
        [str(proxy_node), "-p", "process.platform + ' ' + process.version"],
        text=True, capture_output=True, timeout=10
    )
    if version.returncode or not version.stdout.strip().startswith("linux v"):
        raise RuntimeError("The dedicated AJ proxy Node executable failed its native Linux runtime check: " + (version.stderr or version.stdout).strip())

    # Do not reject TCP 443 solely because ss or /proc reports a listener:
    # owning PID to this Linux process. The real native-Linux bind below is the
    # authority. If another socket truly owns the wildcard endpoint, Node returns
    # EADDRINUSE and we stop without touching that process.
    bind_test = 'const net=require("node:net");const s=net.createServer();s.once("error",e=>{console.error(e.code+": "+e.message);process.exit(2)});s.listen({host:"0.0.0.0",port:443,exclusive:true},()=>s.close(()=>process.exit(0)));'
    test = subprocess.run([str(proxy_node), "-e", bind_test], text=True, capture_output=True, timeout=10)
    if test.returncode:
        reason = (test.stderr or test.stdout or "no diagnostic").strip()
        if "EADDRINUSE" in reason:
            raise RuntimeError("TCP 443 became occupied during the permission check. No process was changed. " + reason)
        raise RuntimeError(
            "The dedicated AJ HTTPS proxy runtime could not bind TCP 443 despite its scoped capability. "
            "The deployment stopped before production startup. " + reason
        )

    print(f"[HTTPS 443] Dedicated proxy runtime ready: {proxy_node}", flush=True)
    print("[HTTPS 443] CAP_NET_BIND_SERVICE is applied only to this AJ proxy Node copy; /usr/bin/node and the backend remain unprivileged.", flush=True)
    return str(proxy_node)



def parse_https_origin(raw: str, *, require_public_hostname: bool = False, allow_local_test_port: bool = False) -> dict:
    """Parse a user-supplied HTTPS origin; keep hostname and service ports separate."""
    import ipaddress
    value = str(raw or "").strip()
    if not value:
        raise RuntimeError("An HTTPS website hostname or URL is required.")
    if "://" not in value:
        value = "https://" + value
    try:
        parsed = urlsplit(value)
        hostname = parsed.hostname
        entered_port = parsed.port
    except ValueError as exc:
        raise RuntimeError(f"Invalid website URL: {exc}") from exc
    if parsed.scheme.lower() != "https":
        raise RuntimeError("The public website URL must use HTTPS. Enter a hostname or https://hostname.")
    if (not hostname or parsed.username or parsed.password or
            parsed.path not in ("", "/") or parsed.query or parsed.fragment):
        raise RuntimeError("Enter an HTTPS origin only, for example https://ajalgohomes.in; do not include credentials, a path, query, or fragment.")
    allowed_ports = (None, 443, 8443) if allow_local_test_port and not require_public_hostname else (None, 443)
    if entered_port not in allowed_ports:
        raise RuntimeError(
            f"HTTPS URL port {entered_port} is prohibited. TCP 443 is the production/shared ingress. "
            "TCP 8443 is permitted only for explicitly selected local-only testing when 443 is occupied."
        )
    hostname = hostname.rstrip(".").lower()
    if not hostname or any(ch.isspace() for ch in hostname):
        raise RuntimeError("The website hostname is empty or contains whitespace.")
    is_ip = False
    try:
        ipaddress.ip_address(hostname)
        is_ip = True
    except ValueError:
        try:
            hostname = hostname.encode("idna").decode("ascii")
        except UnicodeError as exc:
            raise RuntimeError(f"Invalid internationalized hostname: {exc}") from exc
        if len(hostname) > 253:
            raise RuntimeError("The website hostname exceeds the maximum DNS name length.")
        labels = hostname.split(".")
        if any(not label or len(label) > 63 or not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?", label) for label in labels):
            raise RuntimeError(f"Invalid DNS hostname: {hostname}")
    local_name = hostname == "localhost" or hostname.endswith(".localhost") or hostname.endswith(".local") or hostname.endswith(".test")
    if require_public_hostname and (is_ip or local_name or "." not in hostname):
        raise RuntimeError("Hosted deployment requires a public DNS hostname (for example ajalgohomes.in), not localhost, an IP address, or a local-only name.")
    authority = f"[{hostname}]" if ":" in hostname else hostname
    effective_port = entered_port or 443
    origin = f"https://{authority}" if effective_port == 443 else f"https://{authority}:{effective_port}"
    return {"hostname": hostname, "authority": authority, "https_port": effective_port,
            "origin": origin, "is_ip": is_ip, "is_local_name": local_name}


def display_cmd(cmd):
    return subprocess.list2cmdline([str(x) for x in cmd]) if os.name == "nt" else " ".join(__import__("shlex").quote(str(x)) for x in cmd)

def run(cmd, cwd=None, capture=False, input_text=None, check=True, show_command=True, show_output=True, env=None):
    cmd=[str(x) for x in cmd]
    if os.name == "nt" and cmd and cmd[0].lower() in ("npm", "npm.cmd"):
        npm = shutil.which("npm.cmd") or shutil.which("npm")
        if not npm:
            raise RuntimeError("npm.cmd was not found. Node.js 24.x installation must be repaired.")
        # Invoke the .cmd shim through CALL. This avoids the nested-quote failure
        # seen when npm.cmd lives under C:\\Program Files\nodejs.
        tail = subprocess.list2cmdline([str(x) for x in cmd[1:]])
        command_line = f'call "{npm}" {tail}'.rstrip()
        actual = ["cmd.exe", "/d", "/c", command_line]
    else:
        actual=cmd
    if show_command:
        print("\n> " + display_cmd(cmd), flush=True)
    p=subprocess.run(actual, cwd=str(cwd) if cwd else None, text=True, input=input_text, env=env,
                     stdout=subprocess.PIPE if capture else None,
                     stderr=subprocess.STDOUT if capture else None)
    if capture and p.stdout and show_output:
        print(p.stdout, end="" if p.stdout.endswith("\n") else "\n")
    if check and p.returncode:
        raise RuntimeError(f"Command failed ({p.returncode}): {cmd[0]}")
    return p

def menu():
    """Compatibility wrapper for the canonical five-option menu."""
    return show_menu()

def _windows_path_matches(buffer):
    """Return matching directory completions for the current Windows path prefix."""
    import ntpath
    raw = buffer.strip().strip('"').strip("'")
    if raw.endswith(("\\", "/")):
        drive, tail = ntpath.splitdrive(raw)
        parent, prefix = raw, ""
        if drive and not tail.strip("\\/"):
            parent = drive + "\\"
    else:
        parent, prefix = ntpath.split(raw)
    if not parent:
        parent = os.getcwd()
    try:
        with os.scandir(parent) as entries:
            matches = sorted(
                [ntpath.join(parent, entry.name) + "\\"
                 for entry in entries
                 if entry.is_dir(follow_symlinks=False) and entry.name.lower().startswith(prefix.lower())],
                key=str.lower,
            )
        return matches
    except OSError:
        return []


def _read_windows_path_line(prompt):
    """Read a path on one console line; Tab completes and repeated Tab cycles directories."""
    import msvcrt
    buffer = ""
    last_rendered = 0
    cycle_matches = []
    cycle_index = -1
    last_completion = None
    sys.stdout.write(prompt)
    sys.stdout.flush()
    while True:
        key = msvcrt.getwch()
        if key in ("\r", "\n"):
            sys.stdout.write("\n")
            sys.stdout.flush()
            return buffer.strip()
        if key == "\x03":
            raise KeyboardInterrupt
        if key in ("\x00", "\xe0"):
            msvcrt.getwch()  # consume the second byte of a console navigation key
            continue
        if key == "\x08":
            buffer = buffer[:-1]
            cycle_matches = []
            last_completion = None
        elif key == "\t":
            if not cycle_matches or buffer != last_completion:
                cycle_matches = _windows_path_matches(buffer)
                cycle_index = -1
            if cycle_matches:
                cycle_index = (cycle_index + 1) % len(cycle_matches)
                buffer = cycle_matches[cycle_index]
                last_completion = buffer
        else:
            buffer += key
            cycle_matches = []
            last_completion = None
        rendered = prompt + buffer
        sys.stdout.write("\r" + rendered + (" " * max(0, last_rendered - len(rendered))))
        sys.stdout.flush()
        last_rendered = len(rendered)


def ask_path(default):
    """Require an explicit path; on Windows keep one prompt line and support Tab completion."""
    default_text = str(default)
    prompt = f"Installation path [press Enter for DEFAULT: {default_text}]: "
    while True:
        try:
            if os.name == "nt":
                entered = _read_windows_path_line(prompt).strip()
            else:
                entered = input(prompt).strip()
        except EOFError as exc:
            raise RuntimeError("Installation path input closed. No deployment was started.") from exc
        # A blank response accepts the displayed default. This is deliberately
        used_default = not entered or entered.casefold() == "default"
        raw = default_text if used_default else entered
        raw = raw.strip().strip('"').strip("'")
        try:
            expanded = os.path.expandvars(os.path.expanduser(raw))
            candidate = Path(expanded)
            if not candidate.is_absolute():
                raise ValueError("Use an absolute path such as C:\\AjAlgoHomes or D:\\Trading\\AjAlgoHomes.")
            candidate = candidate.resolve()
            if candidate == Path(candidate.anchor) or candidate == Path.home():
                raise ValueError("Choose a dedicated application directory, not a drive root or your home directory.")
            if used_default:
                print(f"DEFAULT INSTALLATION DIRECTORY EXPLICITLY CONFIRMED: {candidate}", flush=True)
            else:
                print(f"CUSTOM INSTALLATION DIRECTORY ENTERED: {candidate}", flush=True)
            return candidate
        except (OSError, RuntimeError, ValueError) as exc:
            print(f"Invalid installation directory: {exc}", flush=True)
            print("Enter a different absolute path, or type DEFAULT.", flush=True)


_WINDOWS_LISTENING_PORTS = None
_LINUX_LISTENING_PORTS = None

def _linux_listening_ports():
    """Read Linux TCP LISTEN sockets without an unprivileged bind to port 443."""
    global _LINUX_LISTENING_PORTS
    if not sys.platform.startswith("linux"):
        return None
    if _LINUX_LISTENING_PORTS is not None:
        return _LINUX_LISTENING_PORTS
    ss = shutil.which("ss")
    if ss:
        try:
            result = subprocess.run([ss, "-H", "-ltn"], capture_output=True, text=True, timeout=12)
            if result.returncode == 0:
                ports = set()
                for line in result.stdout.splitlines():
                    fields = line.split()
                    if len(fields) >= 4:
                        match = re.search(r":(\d+)$", fields[3])
                        if match:
                            ports.add(int(match.group(1)))
                _LINUX_LISTENING_PORTS = ports
                return ports
        except (OSError, subprocess.SubprocessError, ValueError):
            pass
    # when iproute2/net-tools are absent. TCP state 0A means LISTEN.
    try:
        proc_ports = set()
        for table in (Path("/proc/net/tcp"), Path("/proc/net/tcp6")):
            if not table.is_file():
                continue
            for line in table.read_text(encoding="ascii", errors="replace").splitlines()[1:]:
                fields = line.split()
                if len(fields) > 3 and fields[3] == "0A":
                    proc_ports.add(int(fields[1].rsplit(":", 1)[1], 16))
        _LINUX_LISTENING_PORTS = proc_ports
        return proc_ports
    except (OSError, ValueError, IndexError):
        pass
    netstat = shutil.which("netstat")
    if netstat:
        try:
            result = subprocess.run([netstat, "-lnt"], capture_output=True, text=True, timeout=12)
            if result.returncode == 0:
                ports = set()
                for line in result.stdout.splitlines():
                    fields = line.split()
                    if len(fields) >= 4:
                        match = re.search(r":(\d+)$", fields[3])
                        if match:
                            ports.add(int(match.group(1)))
                _LINUX_LISTENING_PORTS = ports
                return ports
        except (OSError, subprocess.SubprocessError, ValueError):
            pass
    return None

def _linux_listener_details(port):
    """Identify a native Linux listener, using privileged /proc inspection when needed.

    `ss -p` may reveal a PID while an unprivileged read of /proc/PID is denied.
    Always use the same sudo-aware snapshot routine used by AJ process cleanup;
    do not mislabel an identifiable AJ proxy as an unknown process.
    """
    ss = shutil.which("ss")
    if not ss:
        return {"description": "Listener detected; ss is unavailable", "supported": False, "root": None, "pids": []}

    def _run_ss(command):
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=12)
            return result.stdout.strip()
        except (OSError, subprocess.SubprocessError):
            return ""

    command = [ss, "-H", "-ltnp", f"sport = :{int(port)}"]
    output = _run_ss(command)
    pids = list(dict.fromkeys(int(x) for x in re.findall(r"pid=(\d+)", output)))
    sudo = shutil.which("sudo")
    if not pids and sudo:
        privileged_output = _run_ss([sudo, "-n", ss, "-H", "-ltnp", f"sport = :{int(port)}"])
        if privileged_output:
            output = privileged_output
            pids = list(dict.fromkeys(int(x) for x in re.findall(r"pid=(\d+)", output)))

    if not pids:
        fuser = shutil.which("fuser")
        if fuser and sudo:
            try:
                result = subprocess.run([sudo, "-n", fuser, "-n", "tcp", str(int(port))],
                                        capture_output=True, text=True, timeout=12)
                fuser_text = (result.stdout + "\n" + result.stderr).strip()
                # fuser output is commonly `443/tcp:  1234 5678`.
                match = re.search(r"(?:^|\n)\s*[^\n:]+:\s*([0-9\s]+)", fuser_text)
                if match:
                    pids = list(dict.fromkeys(int(x) for x in re.findall(r"\d+", match.group(1))))
                    if pids:
                        output = (output + "\n" if output else "") + fuser_text
            except (OSError, subprocess.SubprocessError, ValueError):
                pass

    details = []
    for pid in pids:
        snapshot = _linux_process_snapshot(pid)
        args = snapshot.get("args") or []
        exe = str(snapshot.get("exe") or "unknown")
        cwd = snapshot.get("cwd")
        cmdline = str(snapshot.get("cmdline") or "")
        if not args and not cmdline:
            details.append(f"PID={pid}; process exited or /proc metadata remains inaccessible after sudo inspection")
            continue
        windows_process = (
            exe.lower().endswith(".exe")
            or bool(re.search(r"(?i)(?:[a-z]:[\\/]|/mnt/[a-z]/[^ ]*\.exe(?:\s|$))", cmdline))
            or bool(re.search(r"(?i)(?:^|\s)[a-z]:[\\/]", cmdline))
        )
        root = cwd
        for arg in args[1:]:
            if Path(arg).name.lower() == "proxy-server.js":
                candidate = Path(arg)
                root = (candidate.parent if candidate.is_absolute() else cwd)
                break
        details.append(f"PID={pid}; Process={exe}; CWD={cwd or 'unavailable'}; CommandLine={cmdline}")
        if (not windows_process and "node" in exe.lower()
                and (("proxy-server.js" in cmdline.lower()) or (root and (root / "proxy-server.js").is_file()))):
            return {"description": "; ".join(details), "supported": True,
                    "root": str(root.resolve()) if root else None, "pid": pid,
                    "pids": pids, "exe_path": snapshot.get("exe_path")}

    return {"description": "; ".join(details) or (output or "Listener detected; process owner could not be resolved"),
            "supported": False, "root": None, "pids": pids}


def _linux_process_snapshot(pid):
    """Read a Linux process identity, retrying read-only /proc access via sudo."""
    proc = Path('/proc') / str(pid)
    args = []
    cwd = None
    exe = ''
    exe_path = ''
    try:
        raw = (proc / 'cmdline').read_bytes()
        args = [x.decode(errors='replace') for x in raw.split(b'\0') if x]
    except OSError:
        sudo = shutil.which('sudo')
        if sudo:
            try:
                result = subprocess.run([sudo, '-n', 'cat', str(proc / 'cmdline')],
                                        capture_output=True, timeout=5)
                if result.returncode == 0:
                    args = [x.decode(errors='replace') for x in result.stdout.split(b'\0') if x]
            except (OSError, subprocess.SubprocessError):
                pass
    try:
        cwd = Path(os.readlink(proc / 'cwd')).resolve()
    except OSError:
        sudo = shutil.which('sudo')
        if sudo:
            try:
                result = subprocess.run([sudo, '-n', 'readlink', '-f', str(proc / 'cwd')],
                                        capture_output=True, text=True, timeout=5)
                if result.returncode == 0 and result.stdout.strip():
                    cwd = Path(result.stdout.strip()).resolve()
            except (OSError, subprocess.SubprocessError):
                pass
    try:
        exe_path = os.readlink(proc / 'exe')
    except OSError:
        # cmdline/cwd. Resolve the executable through the same non-interactive
        # privileged path; without this, the AJ proxy may be misclassified as
        # an unknown listener and the installer falls back to the shared-proxy
        # prompt instead of recovering a verified deleted-tree orphan.
        sudo = shutil.which('sudo')
        if sudo:
            try:
                result = subprocess.run([sudo, '-n', 'readlink', str(proc / 'exe')],
                                        capture_output=True, text=True, timeout=5)
                if result.returncode == 0:
                    exe_path = result.stdout.strip()
            except (OSError, subprocess.SubprocessError):
                pass
    if not exe_path:
        exe_path = args[0] if args else ''
    exe = os.path.basename(exe_path) if exe_path else ''
    if not exe and args:
        exe = os.path.basename(args[0])
    return {'pid': int(pid), 'args': args, 'cmdline': ' '.join(args), 'cwd': cwd, 'exe': exe, 'exe_path': exe_path}


def _aj_process_belongs_to_install(snapshot, install_root):
    """Strictly match native Node AJ runtime processes rooted in this install."""
    if not snapshot or not snapshot.get('args'):
        return False
    exe = str(snapshot.get('exe') or '').lower()
    exe_path = str(snapshot.get('exe_path') or '').removesuffix(' (deleted)')
    # Linux production HTTPS proxy runs under a dedicated, capability-enabled
    # Node binary whose basename is `https-proxy-node`, not `node`. Treat it as
    # an AJ runtime only when its command explicitly launches this install's
    # proxy-server.js. This is the process missed by the previous cleanup code.
    dedicated_proxy_runtime = (
        exe_path == '/usr/local/lib/aj-algohomes-runtime/https-proxy-node'
        and 'proxy-server.js' in str(snapshot.get('cmdline') or '').lower()
    )
    if (not exe.startswith('node') and not dedicated_proxy_runtime) or exe.endswith('.exe'):
        return False
    args = snapshot.get('args') or []
    cmdline = snapshot.get('cmdline') or ''
    low = cmdline.lower()
    if any(re.search(r'(?i)(?:^|[\\/])(?:node|nodejs)\.exe(?:\s|$)', arg) for arg in args[:1]):
        return False
    root = Path(install_root).resolve()
    cwd = snapshot.get('cwd')
    rooted = bool(cwd and (cwd == root or root in cwd.parents))
    root_text = str(root).lower()
    command_points_to_root = root_text in low
    proxy_arg_points_to_root = False
    for arg in args[1:]:
        if Path(arg).name.lower() in ('proxy-server.js', 'ajalgohomes.js', 'start-production.js'):
            candidate = Path(arg)
            if candidate.is_absolute() and candidate.parent.resolve(strict=False) == root:
                proxy_arg_points_to_root = True
                break
    if not (rooted or command_points_to_root or proxy_arg_points_to_root):
        return False
    runtime_markers = (
        'ajalgohomes.js', 'start-production.js', 'proxy-server.js',
        'server/index.js', 'server\\index.js',
    )
    return any(marker in low for marker in runtime_markers)


def _stop_previous_aj_runtime(install_root):
    """Stop only native Linux Node processes proven to belong to this AJ install.

    Unrelated listeners (nginx, Apache, other Node applications) are
    never signalled. The function reports remaining listeners instead of killing
    processes whose ownership cannot be established.
    """
    if not sys.platform.startswith('linux'):
        return []
    import signal
    import time

    root = Path(install_root).resolve()
    print('\nOLD AJ RUNTIME / PORT CLEANUP — LINUX ONLY', flush=True)
    print(f'[SCAN] Checking native Linux processes rooted in: {root}', flush=True)
    sudo = shutil.which('sudo')
    ss = shutil.which('ss')
    listener_text = ''
    if ss:
        commands = [[ss, '-H', '-ltnp']]
        if sudo:
            commands.append([sudo, '-n', ss, '-H', '-ltnp'])
        for command in commands:
            try:
                result = subprocess.run(command, capture_output=True, text=True, timeout=12)
                if result.returncode == 0:
                    listener_text = result.stdout.strip()
                    if listener_text:
                        break
            except (OSError, subprocess.SubprocessError):
                pass
    if listener_text:
        print('[SCAN] Current Linux TCP listeners:', flush=True)
        for line in listener_text.splitlines():
            print('  ' + line, flush=True)
    else:
        print('[SCAN] No Linux TCP listeners were returned by ss (or ss is unavailable).', flush=True)

    def report_target_ports():
        if not ss:
            print('[INFO] ss is unavailable; the installer will still perform real bind checks for 443, 5173 and 3001.', flush=True)
            return
        try:
            result = subprocess.run([ss, '-H', '-ltnp'], capture_output=True, text=True, timeout=12)
            if result.returncode != 0:
                print('[INFO] Could not refresh the Linux TCP listener list; the installer will perform real bind checks.', flush=True)
                return
            matches = []
            for line in result.stdout.splitlines():
                fields = line.split()
                local = fields[3] if len(fields) > 3 else ''
                if re.search(r':(?:443|5173|3001)$', local):
                    matches.append(line.strip())
            if matches:
                print('[PORT CHECK] These target ports still have Linux listeners; no unverified process was killed:', flush=True)
                for line in matches:
                    print('  ' + line, flush=True)
            else:
                print('[PORT CHECK] TCP 443, 5173 and 3001: no Linux listeners detected.', flush=True)
        except (OSError, subprocess.SubprocessError):
            print('[INFO] Could not refresh Linux TCP listeners; real bind checks remain authoritative.', flush=True)

    def find_owned_processes():
        found = []
        try:
            proc_entries = list(Path('/proc').iterdir())
        except OSError:
            proc_entries = []
        for entry in proc_entries:
            if not entry.name.isdigit():
                continue
            pid = int(entry.name)
            if pid == os.getpid():
                continue
            snapshot = _linux_process_snapshot(pid)
            if _aj_process_belongs_to_install(snapshot, root):
                found.append(snapshot)
        return found

    candidates = find_owned_processes()

    if not candidates:
        print('[PASS] No running native Linux AJ Node runtime process was found for this installation.', flush=True)
        global _LINUX_LISTENING_PORTS
        _LINUX_LISTENING_PORTS = None
        report_target_ports()
        return []

    print(f'[FOUND] {len(candidates)} AJ-owned runtime process(es) will be stopped:', flush=True)
    for item in candidates:
        print(f"  PID={item['pid']} Process={item['exe']} CWD={item['cwd']} Command={item['cmdline']}", flush=True)

    def signal_confirmed(items, sig):
        for item in items:
            pid = item['pid']
            current = _linux_process_snapshot(pid)
            if not _aj_process_belongs_to_install(current, root):
                continue  # PID exited or was reused; never signal a different process.
            try:
                os.kill(pid, sig)
            except PermissionError:
                if sudo:
                    subprocess.run([sudo, '-n', 'kill', '-' + ('TERM' if sig == signal.SIGTERM else 'KILL'), str(pid)],
                                   capture_output=True, timeout=5)
            except ProcessLookupError:
                pass
            except OSError as exc:
                print(f'[WARNING] Could not signal AJ process PID {pid}: {exc}', flush=True)

    signal_confirmed(candidates, signal.SIGTERM)
    deadline = time.monotonic() + 8.0
    remaining = []
    while time.monotonic() < deadline:
        remaining = find_owned_processes()
        if not remaining:
            break
        # A service manager may respawn an AJ process after SIGTERM. Re-scan by
        # install path and stop only newly verified AJ PIDs as well.
        known = {item['pid'] for item in candidates}
        new_pids = [item for item in remaining if item['pid'] not in known]
        if new_pids:
            print('[INFO] The old AJ runtime respawned; stopping its newly verified AJ process(es).', flush=True)
            candidates.extend(new_pids)
        signal_confirmed(remaining, signal.SIGTERM)
        time.sleep(0.25)
    remaining = find_owned_processes()
    if remaining:
        print('[ACTION] Confirmed AJ-owned processes remain after SIGTERM; sending SIGKILL only to currently verified AJ processes.', flush=True)
        signal_confirmed(remaining, signal.SIGKILL)
        time.sleep(0.5)

    still_running = find_owned_processes()
    if still_running:
        details = ', '.join(f"PID {x['pid']} ({x['exe']})" for x in still_running)
        raise RuntimeError('Could not stop all processes belonging to the previous AJ installation: ' + details)

    _LINUX_LISTENING_PORTS = None
    report_target_ports()
    print('[PASS] AJ-owned Linux runtime cleanup completed. Unrelated processes were left untouched.', flush=True)
    return [x['pid'] for x in candidates]


def _stop_orphaned_aj_https_proxy(install_root):
    """Stop only the known AJ dedicated HTTPS proxy when its launch tree is gone.

    A proxy is considered an orphan only when all identity checks agree:
    * it owns the live TCP/443 listener;
    * it runs the dedicated AJ runtime executable;
    * its command line launches proxy-server.js from the selected install root;
    * its cwd is the deleted selected install root; and
    * the proxy source/configuration files are absent from that root.

    This deliberately does not stop a proxy whose files still exist, a proxy
    rooted elsewhere, or any generic Node/nginx/Apache/IIS process.
    """
    if not sys.platform.startswith("linux"):
        return False
    root = Path(install_root).resolve()
    sudo = shutil.which("sudo")
    if not sudo:
        return False
    listener = _linux_listener_details(443)
    if not listener.get("supported") or not listener.get("pid"):
        return False
    pid = int(listener["pid"])
    exe_path = str(listener.get("exe_path") or "")
    expected_runtime = "/usr/local/lib/aj-algohomes-runtime/https-proxy-node"
    if exe_path.removesuffix(" (deleted)") != expected_runtime:
        print(f"[ORPHAN CHECK] TCP 443 listener executable is not the dedicated AJ proxy ({exe_path or 'unavailable'}); leaving it untouched.", flush=True)
        return False
    snap = _linux_process_snapshot(pid)
    args = snap.get("args") or []
    cmdline = snap.get("cmdline") or ""
    script_arg = next((a for a in args[1:] if Path(a).name == "proxy-server.js"), None)
    if not script_arg:
        return False
    try:
        script_path = Path(script_arg).resolve(strict=False)
    except OSError:
        return False
    if script_path.parent != root:
        return False
    cwd = snap.get("cwd")
    # Linux appends " (deleted)" to a process cwd symlink when its tree was removed.
    # sudo can inspect the same process. Use the privileged readlink fallback;
    # `readlink -f` is intentionally not used because it may fail for deleted cwd.
    try:
        cwd_link = os.readlink(f"/proc/{pid}/cwd")
    except OSError:
        cwd_link = ""
    if not cwd_link:
        try:
            cwd_result = subprocess.run(
                [sudo, "-n", "readlink", f"/proc/{pid}/cwd"],
                capture_output=True, text=True, timeout=5
            )
            if cwd_result.returncode == 0:
                cwd_link = cwd_result.stdout.strip()
        except (OSError, subprocess.SubprocessError):
            cwd_link = ""
    deleted_cwd = cwd_link[:-10] if cwd_link.endswith(" (deleted)") else ""
    if not deleted_cwd or os.path.normpath(deleted_cwd) != os.path.normpath(str(root)):
        print(f"[ORPHAN CHECK] PID {pid} is not confirmed as a deleted-tree process (cwd link: {cwd_link or 'unavailable'}); leaving it untouched.", flush=True)
        return False
    if (root / "proxy-server.js").exists() or (root / "proxy-routes.json").exists():
        return False
    if not re.search(r"(?i)(?:^|\s)proxy-server\.js(?:\s|$)", cmdline):
        return False

    print("\n[ORPHAN DETECTED] TCP 443 is held by the AJ dedicated HTTPS proxy, but its selected deployment tree was deleted.", flush=True)
    print(f"[ORPHAN] PID={pid}; executable={exe_path}; launch tree={root} (deleted)", flush=True)
    print("[ORPHAN] No proxy-server.js or proxy-routes.json remains in that deployment directory.", flush=True)
    print("[ACTION] Stopping this exact orphaned AJ proxy only; unrelated services and other install roots are not signalled.", flush=True)

    # Re-read identity immediately before signalling to protect against PID reuse.
    current_listener = _linux_listener_details(443)
    current = _linux_process_snapshot(pid)
    if (not current_listener.get("supported")
            or int(current_listener.get("pid") or -1) != pid
            or current.get("exe_path", "").removesuffix(" (deleted)") != expected_runtime
            or current.get("cmdline") != cmdline):
        raise RuntimeError("The TCP/443 listener or process identity changed during orphan validation. Nothing was stopped; rerun deployment to inspect the current listener.")
    result = subprocess.run([sudo, "-n", "kill", "-TERM", str(pid)], capture_output=True, text=True, timeout=8)
    if result.returncode != 0:
        raise RuntimeError("Could not stop the verified orphaned AJ HTTPS proxy: " + (result.stderr.strip() or result.stdout.strip() or f"exit {result.returncode}"))

    import time
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if not Path(f"/proc/{pid}").exists():
            break
        time.sleep(0.25)
    if Path(f"/proc/{pid}").exists():
        latest = _linux_process_snapshot(pid)
        if latest.get("cmdline") == cmdline and latest.get("exe_path", "").removesuffix(" (deleted)") == expected_runtime:
            subprocess.run([sudo, "-n", "kill", "-KILL", str(pid)], capture_output=True, text=True, timeout=8)
        time.sleep(0.5)
    if Path(f"/proc/{pid}").exists():
        latest = _linux_process_snapshot(pid)
        if latest.get("cmdline") == cmdline and latest.get("exe_path", "").removesuffix(" (deleted)") == expected_runtime:
            raise RuntimeError(f"Verified orphaned AJ proxy PID {pid} did not exit. TCP 443 has not been reused.")

    global _LINUX_LISTENING_PORTS
    _LINUX_LISTENING_PORTS = None
    if not _is_port_available(443):
        remaining = _linux_listener_details(443)
        raise RuntimeError("The orphaned AJ proxy exited, but TCP 443 is still occupied by another listener: " + remaining.get("description", "owner unknown") + ". No other process was stopped.")
    print("[PASS] Verified orphaned AJ HTTPS proxy stopped; TCP 443 is now confirmed free by a real bind check.", flush=True)
    return True


def _windows_listening_ports():
    """Read the Windows TCP LISTEN table, including IPv4/IPv6 and wildcard binds."""
    global _WINDOWS_LISTENING_PORTS
    if os.name != "nt":
        return None
    if _WINDOWS_LISTENING_PORTS is not None:
        return _WINDOWS_LISTENING_PORTS
    # Query all listeners in one call. Unlike a bind-only probe, this detects
    # listeners bound to a specific LAN address, 0.0.0.0, or IPv6 ::.
    ps = shutil.which("powershell.exe") or shutil.which("pwsh.exe") or shutil.which("powershell")
    if ps:
        script = "$ErrorActionPreference='Stop'; @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Select-Object -ExpandProperty LocalPort -Unique) -join ','"
        try:
            result = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-Command", script],
                                    capture_output=True, text=True, timeout=12)
            if result.returncode == 0:
                ports = {int(x) for x in re.findall(r"\b\d{1,5}\b", result.stdout) if 0 < int(x) <= 65535}
                _WINDOWS_LISTENING_PORTS = ports
                return ports
        except (OSError, subprocess.SubprocessError, ValueError):
            pass
    netstat = shutil.which("netstat.exe") or shutil.which("netstat")
    if netstat:
        try:
            result = subprocess.run([netstat, "-ano", "-p", "tcp"], capture_output=True,
                                    text=True, timeout=12)
            if result.returncode == 0:
                ports = set()
                for line in result.stdout.splitlines():
                    if "LISTENING" not in line.upper():
                        continue
                    match = re.search(r":(\d+)\s+LISTENING\b", line, re.I)
                    if match:
                        ports.add(int(match.group(1)))
                _WINDOWS_LISTENING_PORTS = ports
                return ports
        except (OSError, subprocess.SubprocessError, ValueError):
            pass
    # None signals that the OS listener table could not be read; caller still
    # performs conservative IPv4 and IPv6 bind checks rather than claiming certainty.
    return None

def _linux_privileged_ipv4_bind_check(port: int):
    """Return True/False from a root-owned IPv4 bind probe, or raise if unknown.

    Linux denies ordinary users permission to bind privileged ports (<1024).
    EACCES is therefore NOT evidence that a port is occupied. sudo -v is run
    before local deployment; sudo -n reuses that authentication without a
    surprise password prompt. This probe only binds then closes a socket; it
    never listens, kills, or changes an existing process.
    """
    sudo = shutil.which("sudo")
    if not sudo:
        raise RuntimeError(
            f"Linux denied the unprivileged TCP {port} bind (EACCES), and sudo is unavailable. "
            "The installer cannot distinguish a privileged-port permission denial from a real listener."
        )
    probe = (
        "import socket,sys; p=int(sys.argv[1]); s=socket.socket(socket.AF_INET,socket.SOCK_STREAM); "
        "try_bind=True; "
        "\ntry: s.bind(('0.0.0.0',p))\n"
        "except OSError as e: print(f'{e.errno}:{e.strerror}',file=sys.stderr); sys.exit(10 if e.errno==98 else 11)\n"
        "finally: s.close()"
    )
    try:
        result = subprocess.run(
            [sudo, "-n", sys.executable, "-c", probe, str(int(port))],
            capture_output=True, text=True, timeout=12
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise RuntimeError(f"Could not run the privileged Linux TCP {port} bind check: {exc}") from exc
    if result.returncode == 0:
        print(f"[PORT CHECK] TCP {port}: unprivileged bind was denied by Linux permissions; privileged bind succeeded. Port is AVAILABLE.", flush=True)
        return True
    diagnostic = (result.stderr or result.stdout or f"exit code {result.returncode}").strip()
    if result.returncode == 10 or "98:" in diagnostic or "EADDRINUSE" in diagnostic:
        return False
    raise RuntimeError(
        f"Could not conclusively check Linux TCP {port} with a privileged bind. "
        f"This is not being reported as an occupied port. Diagnostic: {diagnostic}"
    )


def _is_port_available(port, host="127.0.0.1"):
    """Determine whether the production bind endpoint can actually be bound.

    For Linux privileged ports, EACCES from the ordinary process is a permission
    result, not an occupancy result. Retry that case with a short-lived sudo bind
    probe. Listener tables remain diagnostic only; no process is modified.
    """
    port = int(port)
    if os.name == "nt":
        listening = _windows_listening_ports()
        if listening is not None:
            return port not in listening

    for family, bind_host in ((socket.AF_INET, "0.0.0.0"), (socket.AF_INET6, "::")):
        try:
            with socket.socket(family, socket.SOCK_STREAM) as sock:
                if family == socket.AF_INET6:
                    try:
                        sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
                    except OSError:
                        pass
                sock.bind((bind_host, port))
        except OSError as exc:
            if family == socket.AF_INET6 and exc.errno in (
                getattr(__import__("errno"), "EAFNOSUPPORT", 97),
                getattr(__import__("errno"), "EADDRNOTAVAIL", 99),
                getattr(__import__("errno"), "EPROTONOSUPPORT", 93),
            ):
                continue
            # EACCES on Linux ports below 1024 means the caller lacks
            # CAP_NET_BIND_SERVICE. Verify the actual IPv4 production endpoint
            # with sudo rather than falsely labelling it "already in use".
            if (sys.platform.startswith("linux") and port < 1024
                    and exc.errno == getattr(__import__("errno"), "EACCES", 13)):
                return _linux_privileged_ipv4_bind_check(port)
            return False
    return True

def _shared_proxy_reserved_backend_ports(proxy_root):
    """Return backend ports already assigned in the shared proxy route table.

    A route reservation remains significant even when its backend process is
    stopped. Reusing that port would silently redirect the old hostname to the
    new application.
    """
    if not proxy_root:
        return {}
    route_file = Path(proxy_root) / "proxy-routes.json"
    if not route_file.is_file():
        return {}
    try:
        cfg = json.loads(route_file.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        raise RuntimeError(f"Cannot safely inspect existing shared proxy routes: {exc}") from exc
    routes = cfg.get("routes", {})
    if not isinstance(routes, dict):
        raise RuntimeError("Existing shared proxy route file has no valid routes object.")
    reserved = {}
    for hostname, route in routes.items():
        if not isinstance(route, dict):
            continue
        try:
            port = int(route.get("targetPort", 0))
        except (TypeError, ValueError):
            continue
        if 1 <= port <= 65535:
            reserved.setdefault(port, []).append(str(hostname))
    return reserved


def _select_free_port(preferred, candidates, label):
    for port in [int(preferred), *[int(x) for x in candidates if int(x) != int(preferred)]]:
        if _is_port_available(port):
            if port != int(preferred):
                print(f"{label} default port {preferred} is already occupied; automatically selected {port}.", flush=True)
            else:
                print(f"{label} port {port}: AVAILABLE (no TCP listener detected)", flush=True)
            return port
        else:
            print(f"{label} port {port}: OCCUPIED (TCP listener detected); checking fallback ports...", flush=True)
    raise RuntimeError(f"No free {label} port found in candidates: {[preferred, *candidates]}")

def _windows_listener_details(port: int) -> dict:
    """Return the owning Windows listener process as structured data, without changing it."""
    if os.name != "nt":
        return {}
    ps = shutil.which("pwsh.exe") or shutil.which("pwsh") or shutil.which("powershell.exe")
    if not ps:
        return {}
    script = (
        f"$c=Get-NetTCPConnection -State Listen -LocalPort {int(port)} -ErrorAction SilentlyContinue | Select-Object -First 1; "
        "if(-not $c){'{}';exit 0}; "
        "$p=Get-CimInstance Win32_Process -Filter ('ProcessId='+$c.OwningProcess) -ErrorAction SilentlyContinue; "
        "$parent=if($p){Get-CimInstance Win32_Process -Filter ('ProcessId='+$p.ParentProcessId) -ErrorAction SilentlyContinue}; "
        "[pscustomobject]@{pid=[int]$c.OwningProcess;name=[string]$p.Name;path=[string]$p.ExecutablePath;"
        "commandLine=[string]$p.CommandLine;parentPid=[int]$p.ParentProcessId;"
        "parentCommandLine=[string]$parent.CommandLine}|ConvertTo-Json -Compress"
    )
    try:
        result = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-Command", script],
                                capture_output=True, text=True, timeout=15)
        if result.returncode == 0 and result.stdout.strip():
            data = json.loads(result.stdout.strip().splitlines()[-1])
            return data if isinstance(data, dict) else {}
    except Exception:
        pass
    return {}


def _describe_windows_listener(port: int) -> str:
    """Human-readable, read-only description of the Windows TCP listener."""
    details = _windows_listener_details(port)
    if details:
        pid = details.get("pid", "unknown")
        name = details.get("name") or "process name unavailable"
        executable = details.get("path") or "executable path unavailable"
        command = details.get("commandLine") or "command line unavailable"
        parent_pid = details.get("parentPid", "unknown")
        parent_command = details.get("parentCommandLine") or ""
        description = (
            f"PID={pid}; Process={name}; Path={executable}; "
            f"CommandLine={command}; ParentPID={parent_pid}"
        )
        if parent_command:
            description += f"; ParentCommandLine={parent_command}"
        return description

    # netstat's PID and tasklist rather than pretending the listener is known.
    netstat = shutil.which("netstat.exe") or shutil.which("netstat")
    if netstat:
        try:
            result = subprocess.run([netstat, "-ano", "-p", "tcp"], capture_output=True, text=True, timeout=10)
            for line in result.stdout.splitlines():
                match = re.match(r"^\s*TCP\s+\S+:" + str(int(port)) + r"\s+\S+\s+LISTENING\s+(\d+)\s*$", line, re.I)
                if not match:
                    continue
                pid = int(match.group(1))
                tasklist = shutil.which("tasklist.exe") or shutil.which("tasklist")
                process_name = "process name unavailable"
                if tasklist:
                    task = subprocess.run([tasklist, "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                                          capture_output=True, text=True, timeout=10)
                    row = next((x for x in task.stdout.splitlines() if x.strip() and "No tasks" not in x), "")
                    if row:
                        try:
                            process_name = next(csv.reader([row]))[0]
                        except Exception:
                            process_name = row
                return f"PID={pid}; Process={process_name}; Path/CommandLine unavailable (PowerShell process inspection failed)"
        except Exception:
            pass
    return f"TCP {int(port)} listener detected; process identity unavailable (PowerShell/netstat inspection failed)"


def _windows_proxy_root_from_listener(details: dict) -> Path | None:
    """Infer the AJ proxy project root only from a positively identified proxy-server.js command."""
    command = str(details.get("commandLine") or "")
    if not re.search(r'(?i)(?:^|[\\\\/])proxy-server\.js(?:["\s]|$)', command):
        return None
    match = re.search(r'(?i)([A-Z]:\\[^"]*?proxy-server\.js)', command)
    if not match:
        return None
    return Path(match.group(1)).parent.resolve()



def _validate_existing_aj_proxy_root(root: Path) -> None:
    required = (root / "proxy-server.js",
                root / "certs" / "ajtrade-key.pem", root / "certs" / "ajtrade.pem")
    missing = [str(p) for p in required if not p.is_file()]
    if missing:
        raise RuntimeError("The selected shared proxy directory is not a complete AJ production runtime; missing: " + ", ".join(missing))
    proxy_text = (root / "proxy-server.js").read_text(encoding="utf-8-sig", errors="replace")
    if not all(anchor in proxy_text for anchor in ("https.createServer", 'server.on("upgrade"', "server.listen")):
        raise RuntimeError("The existing proxy-server.js does not match the supported AJ HTTPS proxy structure. It was not modified.")

    legacy_launcher = root / "start-production.js"
    consolidated_launcher = root / "ajalgohomes.js"
    if legacy_launcher.is_file():
        start_text = legacy_launcher.read_text(encoding="utf-8-sig", errors="replace")
        # Accept both relative and path.join(ROOT, ...) legacy launcher forms.
        backend_start = re.search(
            r'\bstart\s*\(\s*["\']BACKEND["\']\s*,\s*\[\s*(?:'
            r'["\']server/index\.js["\']|'
            r'path\.join\(\s*ROOT\s*,\s*["\']server["\']\s*,\s*["\']index\.js["\']\s*\)'
            r')\s*\]', start_text)
        proxy_start = re.search(
            r'\bstart\s*\(\s*["\']PROXY["\']\s*,\s*\[\s*(?:'
            r'["\']proxy-server\.js["\']|'
            r'path\.join\(\s*ROOT\s*,\s*["\']proxy-server\.js["\']\s*\)'
            r')\s*\]', start_text)
        if not backend_start or not proxy_start:
            raise RuntimeError("The existing legacy start-production.js does not contain the supported AJ BACKEND/PROXY startup calls. It was not modified.")
        return

    if not consolidated_launcher.is_file():
        raise RuntimeError("The selected shared proxy directory has neither supported production launcher: expected ajalgohomes.js or legacy start-production.js.")
    launcher_text = consolidated_launcher.read_text(encoding="utf-8-sig", errors="replace")
    markers = ("--internal-backend-supervisor", "runBackendSupervisor", "async function startMode(")
    if not all(marker in launcher_text for marker in markers):
        raise RuntimeError("The existing ajalgohomes.js does not match the supported consolidated production supervisor contract. It was not modified.")


def _print_initial_port_status(ports):
    """Print Linux TCP port availability and listener ownership."""
    print("\\nPORT AVAILABILITY CHECK", flush=True)
    for port, label in ports:
        available = _is_port_available(port)
        status = "AVAILABLE" if available else "IN USE"
        print(f"TCP {port} ({label}): {status}", flush=True)
        if not available:
            details = _linux_listener_details(port)
            print("  Listener: " + (details.get("description") or "process identity unavailable"), flush=True)



def _is_ip_address(value: str) -> bool:
    import ipaddress
    try:
        ipaddress.ip_address(str(value).strip().strip("[]"))
        return True
    except ValueError:
        return False

def ask_local_network_config():
    """Collect ingress settings after displaying the platform's current port state."""
    print("\nLOCAL WEBSITE / HTTPS INGRESS CONFIGURATION", flush=True)
    print("The menu and installation settings are collected before deployment prerequisites.", flush=True)
    if _is_headless_linux_server():
        print("[INFO] Headless Linux/SSH session detected. A browser cannot be opened on this server.", flush=True)
        print("[INFO] For a cloud server accessed from another computer, answer N and enter the public website hostname.", flush=True)
        local_answer = input("Is this deployment accessible only from this server itself? [y/N]: ").strip().lower()
        local_only = local_answer in ("y", "yes")
        if local_only:
            print("[WARNING] Local-only mode maps the hostname to 127.0.0.1 on this server and creates a private AJ certificate.", flush=True)
            print("[WARNING] A remote workstation browser will not automatically trust that private CA. For public production HTTPS, use Hosted Server deployment (option 3) to provision a publicly trusted Let's Encrypt certificate.", flush=True)
        else:
            print("[TLS NOTICE] This local-deployment route provisions a private AJ root CA. The Linux server will trust it, but remote workstation browsers will not trust it automatically.", flush=True)
            print("[TLS NOTICE] For a public domain with browser-trusted HTTPS, use Hosted Server deployment (option 3), which obtains a Let's Encrypt certificate after public DNS and TCP 80/443 checks.", flush=True)
    else:
        local_answer = input("Local-only access on this PC? [Y/n]: ").strip().lower()
        local_only = local_answer in ("", "y", "yes")

    # Inventory the required ports before asking for the website/domain.
    _print_initial_port_status([(443, "HTTPS ingress"), (3001, "Backend/API"),
                                (5173, "Frontend")])
    frontend_port = _select_free_port(5173, [5000, 5001, 5174, 5180, 5500], "Frontend")
    backend_port = _select_free_port(3001, list(range(3002, 3011)), "Backend/API")

    if local_only:
        print("Examples: https://localhost | https://your-domain.example", flush=True)
        raw = input("Local website URL [https://localhost]: ").strip() or "https://localhost"
    else:
        raw = input("LAN/custom-domain HTTPS website URL: ").strip()
        if not raw:
            raise RuntimeError("A LAN/custom-domain HTTPS URL is required when Local-only access is No.")

    parsed_origin = parse_https_origin(raw, allow_local_test_port=local_only)
    host = parsed_origin["hostname"]
    authority = parsed_origin["authority"]
    aliases = []
    if not _is_ip_address(host) and host not in {"localhost"} and "." in host:
        suggested_alias = ("www." + host) if not host.startswith("www.") else ""
        if suggested_alias:
            alias_answer = input(f"Add www alias {suggested_alias} to this website and certificate? [Y/n]: ").strip().lower()
            if alias_answer not in ("n", "no"):
                aliases.append(suggested_alias)
        extra_aliases = input("Additional DNS aliases (comma-separated, optional): ").strip()
        if extra_aliases:
            aliases.extend(x.strip().lower().rstrip(".") for x in extra_aliases.split(",") if x.strip())
    # Validate DNS aliases and optionally include this server's LAN/public IPs.
    aliases = list(dict.fromkeys(aliases))
    import ipaddress
    for alias in aliases:
        try:
            ipaddress.ip_address(alias)
        except ValueError:
            if not re.fullmatch(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*", alias):
                raise RuntimeError(f"Invalid additional DNS hostname: {alias}")
    if not local_only and not _is_ip_address(host):
        add_ip_routes = input("Include detected LAN and public IPv4 addresses as certificate/proxy aliases for direct-IP testing? [Y/n]: ").strip().lower()
        if add_ip_routes not in ("n", "no"):
            try:
                aliases.append(_detect_lan_ipv4())
            except Exception as exc:
                print(f"[INFO] LAN IPv4 alias not added: {exc}", flush=True)
            try:
                with urllib.request.urlopen("https://api.ipify.org", timeout=5) as response:
                    detected_public_ip = response.read().decode().strip()
                ipaddress.ip_address(detected_public_ip)
                if not ipaddress.ip_address(detected_public_ip).is_private:
                    aliases.append(detected_public_ip)
            except Exception as exc:
                print(f"[INFO] Public egress IPv4 alias not added: {exc}", flush=True)
    network_aliases = list(dict.fromkeys(aliases))
    if parsed_origin["https_port"] == 8443:
        raise RuntimeError("Do not enter :8443 manually. The installer assigns 8443 only after detecting an occupied 443 listener.")

    shared_proxy_root = None
    local_test_fallback = False
    if _is_port_available(443):
        ingress_mode = "https-443-direct"
        https_port = 443
        print("[PASS] TCP 443 is available. This installation will use it directly.", flush=True)
    else:
        linux_listener = _linux_listener_details(443) if sys.platform.startswith("linux") else None
        windows_listener = _windows_listener_details(443) if os.name == "nt" else {}
        owner = linux_listener["description"] if linux_listener else (
            _describe_windows_listener(443) if os.name == "nt" else "Listener detected; owner unavailable"
        )
        print("\nTCP 443 IS ALREADY IN USE", flush=True)
        print("Existing listener:", owner, flush=True)
        windows_command = str(windows_listener.get("commandLine") or "")
        windows_name = str(windows_listener.get("name") or "").lower()
        windows_proxy_candidate = (
            os.name == "nt" and windows_name in {"node.exe", "node"}
            and bool(re.search(r'(?i)(?:^|[\\/])proxy-server\.js(?:["\s]|$)', windows_command))
        )
        supported_shared_proxy = windows_proxy_candidate or bool(linux_listener and linux_listener.get("supported"))
        if supported_shared_proxy:
            print("\nThe process using TCP 443 is a supported shared proxy.", flush=True)
            print("The deployment can add this hostname while preserving existing routes.", flush=True)
            upgrade = input("Add this hostname to the existing shared HTTPS proxy on port 443? [y/N]: ").strip().lower()
            if upgrade in ("y", "yes"):
                inferred_windows_root = _windows_proxy_root_from_listener(windows_listener) if os.name == "nt" else None
                default_proxy_root = ((linux_listener.get("root") or "/usr/AjAlgoHomes") if sys.platform.startswith("linux")
                                      else (str(inferred_windows_root) if inferred_windows_root else r"C:\AI-Institutional"))
                entered_root = input(f"Existing shared proxy project directory [{default_proxy_root}]: ").strip() or default_proxy_root
                shared_proxy_root = str(Path(entered_root).expanduser().resolve())
                _validate_existing_aj_proxy_root(Path(shared_proxy_root))
                proxy_source_text = (Path(shared_proxy_root) / "proxy-server.js").read_text(encoding="utf-8-sig", errors="replace")
                dynamic_contract = ("AJ_MULTI_HOST_PROXY_V1", "function readRoutes()", "function routeFor(", "const ROUTES_FILE", "Number(route.targetPort)")
                if sys.platform.startswith("linux") and not all(marker in proxy_source_text for marker in dynamic_contract):
                    raise RuntimeError("The existing shared proxy does not support live multi-host route reload. Upgrade it before retrying; it has not been modified.")
                if os.name == "nt" and not all(marker in proxy_source_text for marker in dynamic_contract):
                    print("[INFO] An older supported shared proxy was detected; a guarded upgrade/restart will be used.", flush=True)
                reserved_backend_ports = _shared_proxy_reserved_backend_ports(shared_proxy_root)
                if backend_port in reserved_backend_ports:
                    owners = ", ".join(reserved_backend_ports[backend_port])
                    print(f"[RESERVED] Backend/API port {backend_port} is assigned to existing route(s): {owners}.", flush=True)
                    fallback_ports = [p for p in range(3002, 3011) if p not in reserved_backend_ports and _is_port_available(p)]
                    if not fallback_ports:
                        raise RuntimeError("No free backend port remains after preserving existing shared-proxy route reservations.")
                    backend_port = fallback_ports[0]
                    print(f"[PASS] New application backend assigned TCP {backend_port}.", flush=True)
                ingress_mode = "shared-existing-aj-proxy"
                https_port = 443
                print("[PASS] Shared proxy validated. Its configuration will be backed up before modification.", flush=True)
            else:
                if sys.platform.startswith("linux"):
                    raise RuntimeError("Shared HTTPS 443 was declined. Linux deployment requires port 443; the existing proxy was left untouched.")
                if not local_only:
                    raise RuntimeError("Shared proxy attachment was declined. LAN/public deployment requires TCP 443; no alternate HTTPS port will be assigned.")
                if not _is_port_available(8443):
                    raise RuntimeError("TCP 8443 is also occupied. Free it and retry; the existing listener was left untouched.")
                ingress_mode, https_port, local_test_fallback = "local-test-https-8443", 8443, True
                print("[TEST MODE] TCP 443 remains untouched. Using local-only HTTPS port 8443.", flush=True)
        else:
            print("TCP 443 is in use, and the current process is not a shared proxy.", flush=True)
            print("The existing TCP 443 listener will be preserved; it will not be stopped or modified.", flush=True)
            if not local_only:
                raise RuntimeError("TCP 443 is occupied by a process that is not a shared proxy. Hosted/LAN deployment requires an available TCP 443 listener or a supported shared proxy. No existing process was changed.")
            if not _is_port_available(8443):
                raise RuntimeError("TCP 443 is occupied and TCP 8443 is also unavailable. No existing listener was changed; free TCP 8443 and retry.")
            ingress_mode, https_port, local_test_fallback = "local-test-https-8443", 8443, True
            # Keep the hostname entered by the user. Only the port changes.
            print(f"[FALLBACK] Assigning TCP 8443 to this domain: https://{authority}:8443.", flush=True)

    origin = f"https://{authority}" + (f":{https_port}" if https_port != 443 else "") + "/"
    config = {
        "local_only": local_only, "origin": origin, "hostname": host,
        "host_aliases": network_aliases,
        "https_port": https_port, "frontend_port": frontend_port,
        "backend_port": backend_port, "ingress_mode": ingress_mode,
        "shared_proxy_root": shared_proxy_root,
        "https_443_only": https_port == 443,
        "local_test_fallback": local_test_fallback,
        "configured_at": dt.datetime.now().astimezone().isoformat()
    }
    print("\nPORT ALLOCATION", flush=True)
    print(f"HTTPS ingress: {https_port} | URL: {origin}", flush=True)
    if local_test_fallback:
        print("[WARNING] TCP 8443 is for local testing only; it is not the production/public HTTPS ingress.", flush=True)
    elif shared_proxy_root:
        print("Ingress owner: existing shared proxy | " + shared_proxy_root, flush=True)
    else:
        print("Ingress owner: this installation's HTTPS proxy", flush=True)
    print(f"Frontend (internal):  {frontend_port}", flush=True)
    print(f"Backend/API (internal): {backend_port}", flush=True)
    return config


def _read_env_file(path):
    values = {}
    if not path or not Path(path).is_file():
        return values
    for line in Path(path).read_text(encoding="utf-8-sig", errors="replace").splitlines():
        m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$", line)
        if m:
            values[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    return values


def _detect_lan_ipv4() -> str:
    """Return the preferred private LAN IPv4 without sending application data."""
    import ipaddress
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("192.0.2.1", 9))
        candidate = probe.getsockname()[0]
    finally:
        probe.close()
    address = ipaddress.ip_address(candidate)
    if not address.is_private or address.is_loopback or address.is_link_local:
        raise RuntimeError(f"Could not determine a usable private LAN IPv4 address (detected {candidate}).")
    return candidate


def _is_wsl_environment() -> bool:
    if not sys.platform.startswith("linux"):
        return False
    if os.environ.get("WSL_DISTRO_NAME") or os.environ.get("WSL_INTEROP"):
        return True
    try:
        return "microsoft" in Path("/proc/version").read_text(encoding="utf-8", errors="ignore").lower()
    except OSError:
        return False


def _install_wsl_windows_user_ca(ca_cert: Path) -> None:
    """Trust the WSL-generated AJ root CA for Windows browsers under this user.

    Chrome and Brave consume the Windows CurrentUser Root store. Firefox is
    explicitly configured to import Windows enterprise roots; existing Firefox
    profiles also receive the equivalent user preference for older installations.
    No elevation, LocalMachine store, private key, or browser-specific certificate
    database is required.
    """
    if not _is_wsl_environment():
        return
    if not ca_cert.is_file() or ca_cert.stat().st_size < 100:
        raise RuntimeError(f"WSL Windows-browser trust was requested, but the AJ root CA is missing: {ca_cert}")

    openssl = shutil.which("openssl")
    if openssl:
        inspect = subprocess.run(
            [openssl, "x509", "-in", str(ca_cert), "-noout", "-subject", "-issuer", "-ext", "basicConstraints"],
            capture_output=True, text=True
        )
        details = (inspect.stdout or "") + (inspect.stderr or "")
        if inspect.returncode != 0 or not re.search(r"CA\s*:\s*TRUE", details, re.IGNORECASE):
            raise RuntimeError(
                "Refusing Windows browser trust installation because the selected file is not a valid CA certificate: "
                + str(ca_cert) + ((" | " + details.strip()[-800:]) if details.strip() else "")
            )

    powershell = shutil.which("powershell.exe") or shutil.which("pwsh.exe")
    wslpath = shutil.which("wslpath")
    if not powershell or not wslpath:
        raise RuntimeError("WSL Windows-browser trust requires powershell.exe and wslpath; enable WSL interoperability and retry.")

    converted = subprocess.run([wslpath, "-w", str(ca_cert.resolve())], capture_output=True, text=True)
    if converted.returncode or not converted.stdout.strip():
        raise RuntimeError("Could not convert the WSL AJ root CA path for Windows: " + (converted.stderr or converted.stdout).strip())
    win_cert = converted.stdout.strip()
    answer = input("[TLS] Trust this deployment's AJ root CA for Chrome, Firefox and Brave in the current Windows user? [Y/n]: ").strip().lower()
    if answer not in ("", "y", "yes"):
        raise RuntimeError("Windows browser certificate trust was declined. Linux deployment stopped before production startup.")

    payload = __import__("base64").b64encode(win_cert.encode("utf-8")).decode("ascii")
    script = r"""$ErrorActionPreference='Stop'
$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__CERT__'))
if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "AJ root CA is not visible to Windows: $p" }
$cert=[System.Security.Cryptography.X509Certificates.X509Certificate2]::new($p)
$bc=$cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.19' } | Select-Object -First 1
if (-not $bc -or -not $bc.CertificateAuthority) { throw 'Selected certificate does not assert CA:TRUE; refusing to trust a server leaf certificate as a root CA.' }

$store=[System.Security.Cryptography.X509Certificates.X509Store]::new('Root','CurrentUser')
$store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
try {
  $existing=$store.Certificates | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
  if (-not $existing) { $store.Add($cert) }
  $verified=$store.Certificates | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
  if (-not $verified) { throw 'AJ root CA was not found in CurrentUser Trusted Root after import.' }
} finally { $store.Close() }

$policy='HKCU:\Software\Policies\Mozilla\Firefox\Certificates'
New-Item -Path $policy -Force | Out-Null
New-ItemProperty -Path $policy -Name ImportEnterpriseRoots -PropertyType DWord -Value 1 -Force | Out-Null

# Also seed existing profiles. Preserve every existing user.js line and avoid duplicates.
$pref='user_pref("security.enterprise_roots.enabled", true);'
$profileRoots=@(
  (Join-Path $env:APPDATA 'Mozilla\Firefox\Profiles'),
  (Join-Path $env:LOCALAPPDATA 'Mozilla\Firefox\Profiles')
) | Select-Object -Unique
$updated=0
foreach ($root in $profileRoots) {
  if (-not (Test-Path -LiteralPath $root -PathType Container)) { continue }
  Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue | ForEach-Object {
    $userJs=Join-Path $_.FullName 'user.js'
    if (Test-Path -LiteralPath $userJs -PathType Leaf) {
      $content=Get-Content -LiteralPath $userJs -Raw
      if ($content -match 'user_pref\(["'']security\.enterprise_roots\.enabled["'']\s*,') {
        $updatedContent = [regex]::Replace($content, 'user_pref\(["'']security\.enterprise_roots\.enabled["'']\s*,\s*(?:true|false)\s*\)\s*;', $pref)
        if ($updatedContent -ne $content) {
          Copy-Item -LiteralPath $userJs -Destination ($userJs + '.aj-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -ErrorAction Stop
          Set-Content -LiteralPath $userJs -Value $updatedContent -Encoding UTF8
          $updated++
        }
      } else {
        Copy-Item -LiteralPath $userJs -Destination ($userJs + '.aj-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -ErrorAction Stop
        Add-Content -LiteralPath $userJs -Value $pref -Encoding UTF8
        $updated++
      }
    } else {
      Set-Content -LiteralPath $userJs -Value $pref -Encoding UTF8
      $updated++
    }
  }
}
Write-Output ('AJ_CA_TRUSTED:' + $cert.Thumbprint)
Write-Output 'AJ_CHROME_BRAVE_TRUST:CURRENT_USER_ROOT'
Write-Output 'AJ_FIREFOX_ENTERPRISE_ROOTS:ENABLED'
Write-Output ('AJ_FIREFOX_PROFILES_UPDATED:' + $updated)
""".replace("__CERT__", payload)
    encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
    result = subprocess.run(
        [powershell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
        capture_output=True, text=True, timeout=45
    )
    output = (result.stdout or "") + "\n" + (result.stderr or "")
    required = ("AJ_CA_TRUSTED:", "AJ_CHROME_BRAVE_TRUST:CURRENT_USER_ROOT", "AJ_FIREFOX_ENTERPRISE_ROOTS:ENABLED")
    if result.returncode != 0 or not all(marker in output for marker in required):
        raise RuntimeError("Windows current-user browser certificate installation failed: " + (output.strip() or "PowerShell import/verification failed")[-1600:])
    print("[INFO] Restart Chrome, Firefox and Brave before testing the HTTPS hostname.", flush=True)


def _configure_windows_hosts(hostname: str, address: str) -> None:
    ps = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps:
        raise RuntimeError("Windows PowerShell is required to update the Windows hosts file.")
    payload = __import__("base64").b64encode(json.dumps({"hostname": hostname, "address": address}).encode()).decode()
    script = r'''
$ErrorActionPreference = 'Stop'
$cfg = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__CFG__')) | ConvertFrom-Json
$hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$lines = @(Get-Content -LiteralPath $hostsPath -ErrorAction Stop)
$websiteHost = [string]$cfg.hostname; $address = [string]$cfg.address
$kept = [System.Collections.Generic.List[string]]::new()
foreach ($line in $lines) {
  $body = ($line -split '#',2)[0].Trim()
  if (-not $body) { $kept.Add($line); continue }
  $parts = @($body -split '\s+')
  # Remove malformed literal-backtick entries from older launcher metadata,
  # but only when they carry our own marker. Never alter unmanaged host entries.
  if ($line -match '#\s*AJ-ALGOHOMES-MANAGED' -and $line -match [regex]::Escape($websiteHost)) { continue }
  if ($parts.Count -gt 1 -and $parts[1..($parts.Count-1)] -contains $websiteHost) {
    if ($line -notmatch '#\s*AJ-ALGOHOMES-MANAGED') { throw "Conflicting unmanaged hosts entry exists for $websiteHost; it was not modified." }
    continue
  }
  if ($line -match '#\s*AJ-ALGOHOMES-LOCALHOST') { continue }
  $kept.Add($line)
}
if (-not ($kept | Where-Object { $p = (($_ -split '#',2)[0] -split '\s+'); $p.Count -gt 1 -and $p[0] -eq '127.0.0.1' -and $p[1..($p.Count-1)] -contains 'localhost' })) { $kept.Add("127.0.0.1`tlocalhost`t# AJ-ALGOHOMES-LOCALHOST") }
$kept.Add("$address`t$websiteHost`t# AJ-ALGOHOMES-MANAGED")
Set-Content -LiteralPath $hostsPath -Value $kept -Encoding ascii
ipconfig.exe /flushdns | Out-Null
try { Clear-DnsClientCache -ErrorAction SilentlyContinue } catch {}
Write-Output 'HOSTS_UPDATED'
''' .replace('__CFG__', payload)
    encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
    check = subprocess.run(
        [ps, "-NoProfile", "-NonInteractive", "-Command",
         "([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"],
        capture_output=True, text=True, timeout=20)
    elevated = check.returncode == 0 and check.stdout.strip().lower() == "true"
    if elevated:
        result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
                                capture_output=True, text=True, timeout=60)
        if result.returncode == 0 and "HOSTS_UPDATED" not in result.stdout:
            raise RuntimeError("Windows hosts-file updater exited without its success marker: " + (result.stdout or result.stderr).strip()[-1000:])
    else:
        encoded_literal = encoded.replace("'", "''")
        command = (
            "$ErrorActionPreference='Stop'; "
            "$exe=(Get-Command powershell.exe -ErrorAction Stop).Source; "
            f"$childArgs='-NoProfile -ExecutionPolicy Bypass -EncodedCommand {encoded_literal}'; "
            "$p=Start-Process -FilePath $exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList $childArgs; "
            "if($null -eq $p){exit 1}; exit $p.ExitCode"
        )
        result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command],
                                capture_output=True, text=True, timeout=90)
    if result.returncode:
        raise RuntimeError("Windows hosts-file update failed: " + (result.stderr or result.stdout or "UAC was declined").strip()[-1200:])
    # Verify the elevated child actually wrote the intended mapping. A zero
    # Start-Process exit code alone is not sufficient evidence of success.
    verify_host = __import__("base64").b64encode(hostname.encode("utf-8")).decode("ascii")
    verify_script = (
        "$p=Join-Path $env:SystemRoot 'System32\\drivers\\etc\\hosts'; "
        "$h=Get-Content -LiteralPath $p -ErrorAction Stop; "
        f"$wanted=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{verify_host}')); "
        "$found=$false; foreach($line in $h){$body=($line -split '#',2)[0].Trim(); "
        "if(($body -split '\\s+') -contains $wanted){$found=$true;break}}; "
        "if(-not $found){exit 2}; Write-Output 'HOSTS_VERIFIED'"
    )
    verified = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-Command", verify_script],
                              capture_output=True, text=True, timeout=20)
    if verified.returncode or "HOSTS_VERIFIED" not in verified.stdout:
        raise RuntimeError("Windows hosts-file update could not be verified: " + (verified.stderr or verified.stdout or "mapping not found").strip()[-1000:])


_SUDO_KEEPALIVE_STARTED = False

def _start_sudo_keepalive() -> None:
    """Keep the single initial sudo authorization alive during a long deployment."""
    global _SUDO_KEEPALIVE_STARTED
    if _SUDO_KEEPALIVE_STARTED:
        return
    import threading, time
    stop = threading.Event()
    def refresh():
        while not stop.wait(45):
            subprocess.run(["sudo", "-n", "-v"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    thread = threading.Thread(target=refresh, name="aj-sudo-keepalive", daemon=True)
    thread.start()
    _SUDO_KEEPALIVE_STARTED = True


def _configure_linux_hosts(hostname: str, address: str) -> None:
    if not shutil.which("sudo"):
        raise RuntimeError("sudo is required to update /etc/hosts.")
    run(["sudo", "-v"], show_command=False)
    _start_sudo_keepalive()
    payload = __import__("base64").b64encode(json.dumps({"hostname": hostname, "address": address}).encode()).decode()
    code = r'''import base64,json,pathlib,sys
c=json.loads(base64.b64decode(sys.argv[1])); host=c['hostname']; addr=c['address']; p=pathlib.Path('/etc/hosts')
lines=p.read_text().splitlines(); out=[]; localhost=False
for line in lines:
 body=line.split('#',1)[0].strip(); parts=body.split()
 if len(parts)>1 and parts[0]=='127.0.0.1' and 'localhost' in parts[1:]: localhost=True
 if host in parts[1:]:
  if 'AJ-ALGOHOMES-MANAGED' not in line: raise SystemExit('Conflicting unmanaged /etc/hosts entry exists for '+host)
  continue
 if 'AJ-ALGOHOMES-LOCALHOST' in line: continue
 out.append(line)
if not localhost: out.append('127.0.0.1 localhost # AJ-ALGOHOMES-LOCALHOST')
out.append(f'{addr} {host} # AJ-ALGOHOMES-MANAGED')
p.write_text('\n'.join(out)+'\n')
'''
    result = subprocess.run(["sudo","python3","-c",code,payload],capture_output=True,text=True)
    if result.returncode:
        raise RuntimeError("Could not update /etc/hosts: " + (result.stderr or result.stdout).strip())
    subprocess.run(["sudo","-n","resolvectl","flush-caches"],capture_output=True)


def configure_hosts_entry(network: dict) -> None:
    """Ensure localhost and selected website hostname resolve before TLS provisioning."""
    host = str(network.get("hostname") or "").strip().strip("[]").lower().rstrip(".")
    if not host or host == "localhost" or host.endswith(".localhost"):
        print("[PASS] Website hostname uses the built-in localhost resolver.", flush=True)
        return
    try:
        import ipaddress
        ipaddress.ip_address(host)
        print("[PASS] Website URL is an IP address; no hostname mapping is required.", flush=True)
        return
    except ValueError:
        pass
    if network.get("hosted_public_ip"):
        address = str(network["hosted_public_ip"]); source = "authoritative DNS lookup (nslookup)"
    elif network.get("local_only"):
        address = "127.0.0.1"; source = "local loopback"
    else:
        address = _detect_lan_ipv4(); source = "detected local LAN interface"; network["lan_ipv4"] = address
    if os.name == "nt":
        _configure_windows_hosts(host, address)
    elif sys.platform.startswith("linux"):
        # file from this branch. sudo authorization above is the sole admin
        # boundary for /etc/hosts on Linux.
        _configure_linux_hosts(host, address)
        if _is_wsl_environment():
            print(
                "[INFO] WSL deployment updated Linux /etc/hosts only; "
                "no Windows PowerShell or Windows Administrator prompt was used. "
                "For a Windows browser using a custom hostname, configure that "
                "hostname in Windows separately, or use https://localhost.",
                flush=True,
            )
    else:
        raise RuntimeError("Hosts-file management supports Windows and Linux only.")
    network["hosts_entry"] = f"{address} {host}"
    print(f"[PASS] Hosts mapping: {host} -> {address} ({source})", flush=True)
    # file has been rewritten. Retry the OS resolver after the explicit cache flush.
    resolved = None
    last_error = None
    for attempt in range(6):
        try:
            resolved = socket.gethostbyname(host)
            if resolved == address:
                break
            last_error = RuntimeError(f"resolved to {resolved}, expected {address}")
        except OSError as exc:
            last_error = exc
        if attempt < 5:
            time.sleep(0.5)
    if resolved != address:
        hosts_path = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "drivers" / "etc" / "hosts" if os.name == "nt" else Path("/etc/hosts")
        raise RuntimeError(
            f"Hosts-file update completed, but the operating-system resolver did not return {address} for {host} "
            f"after cache flush and retries. Last resolver result: {last_error}. "
            f"Inspect {hosts_path} for a whitespace-separated line '{address} {host}'. "
            "Do not continue with deployment until name resolution is correct."
        )
    print(f"[PASS] Name resolution verified: {host} -> {resolved}", flush=True)


def ask_primary_admin_email(network, existing_env_path=None):
    """Collect the installer-selected email for the SQLite first-run SuperAdmin."""
    host = str(network.get("hostname") or "localhost").strip().lower()
    existing = _read_env_file(existing_env_path)
    default_email = existing.get("AJ_PRIMARY_ADMIN_EMAIL") or f"superadmin@{host}"
    print("\nINITIAL SUPERADMIN CONFIGURATION", flush=True)
    print("The first SuperAdmin account will be created in SQLite during one-time setup.", flush=True)
    email = input(f"SuperAdmin Email [{default_email}]: ").strip() or default_email
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise RuntimeError("Enter a valid SuperAdmin email address.")
    normalized_email = email.lower()
    tenant_domain = normalized_email.rsplit("@", 1)[1]
    network["primary_admin_email"] = normalized_email
    network["default_tenant_name"] = tenant_domain
    network["default_tenant_domain"] = tenant_domain
    network["existing_env_values"] = existing
    print(f"SuperAdmin email selected: {normalized_email}", flush=True)
    print(f"Default Tenant derived from email domain: {tenant_domain}", flush=True)
    return normalized_email


def selected_repository():
    """Ask for the application repository only after the user selects deployment."""
    print("\nAPPLICATION SOURCE REPOSITORY", flush=True)
    print("Press Enter to use the AJ Institutional GitHub repository shown below.", flush=True)
    while True:
        entered = input(f"GitHub repository URL [{DEFAULT_REPOSITORY}]: ").strip()
        candidate = entered or DEFAULT_REPOSITORY
        try:
            return github_repo_url(candidate)
        except RuntimeError as exc:
            print(f"Invalid repository URL: {exc}", flush=True)


def _python_executable():
    for candidate in ("python", "python3", "py"):
        path = shutil.which(candidate)
        if not path: continue
        try:
            args = [path, "-3", "--version"] if candidate == "py" else [path, "--version"]
            if subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
                return path
        except Exception:
            pass
    return sys.executable

def _ensure_python_tools():
    py = _python_executable()
    # pip is part of the Python prerequisite set. Bootstrap it if the distro omitted it.
    pip_ok = subprocess.run([py, "-m", "pip", "--version"], stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL).returncode == 0
    if not pip_ok:
        if os.name == "nt":
            run([py, "-m", "ensurepip", "--upgrade"])
        elif shutil.which("apt-get"):
            sudo = shutil.which("sudo")
            if not sudo: raise RuntimeError("pip is missing. Install python3-pip or configure sudo, then rerun.")
            run([sudo, "apt-get", "update"])
            run([sudo, "apt-get", "install", "-y", "--no-upgrade", "python3-pip", "python3-venv"])
        else:
            run([py, "-m", "ensurepip", "--upgrade"])
    pip_ok = subprocess.run([py, "-m", "pip", "--version"], stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL).returncode == 0
    if not pip_ok:
        raise RuntimeError("pip is still unavailable after automatic bootstrap. Install pip for the detected Python and rerun.")
    # uv is an installer/build utility prerequisite for the deployment environment.
    tools = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", ""))
    if not str(tools):
        raise RuntimeError("AJ_DEPLOY_TOOLS_DIR is not set; refusing to install UV outside the selected deployment directory.")
    uv_bin = tools / "uv-bin"
    uv_bin.mkdir(parents=True, exist_ok=True)
    uv = shutil.which("uv")
    if not uv and os.name != "nt":
        uv_env = os.environ.copy()
        uv_env["UV_INSTALL_DIR"] = str(uv_bin)
        uv_env["UV_NO_MODIFY_PATH"] = "1"
        result = subprocess.run(["bash", "-lc", "curl -LsSf https://astral.sh/uv/install.sh | sh"], env=uv_env)
        if result.returncode:
            raise RuntimeError("Official UV installer failed. Install UV manually into " + str(uv_bin))
        os.environ["PATH"] = str(uv_bin) + os.pathsep + os.environ.get("PATH", "")
        uv = shutil.which("uv")
    elif not uv and os.name == "nt":
        uv = _install_uv_windows()
        os.environ["PATH"] = str(uv_bin) + os.pathsep + os.environ.get("PATH", "")
    if not uv:
        # Verify module entry point as a fallback if the user Scripts folder isn't on PATH.
        if subprocess.run([py, "-m", "uv", "--version"], stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL).returncode != 0:
            raise RuntimeError("uv installation could not be verified. The installer retained its workspace; install uv and rerun.")

def _windows_install_official_msi(kind):
    """Install Node.js 24 or PowerShell 7 from official vendor MSI without opening a terminal window."""
    ps = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps:
        raise RuntimeError("Windows PowerShell 5.1 is required to bootstrap Windows prerequisites.")
    if kind == "node":
        script = r"""
$ErrorActionPreference='Stop'
$idx=Invoke-RestMethod 'https://nodejs.org/dist/index.json'
$r=$idx | Where-Object { $_.version -match '^v24\.' -and $_.files -contains 'win-x64-msi' } | Select-Object -First 1
if(-not $r){throw 'No Node.js 24 MSI release found'}
$name='node-'+$r.version+'-x64.msi'
$url='https://nodejs.org/dist/'+$r.version+'/'+$name
"""
        label = "Node.js 24"
    elif kind == "pwsh":
        script = r"""
$ErrorActionPreference='Stop'
$r=Invoke-RestMethod -Headers @{ 'User-Agent'='AJ-Institutional-Deployment-Kit' } 'https://api.github.com/repos/PowerShell/PowerShell/releases/latest'
$a=$r.assets | Where-Object { $_.name -match 'win-x64\.msi$' } | Select-Object -First 1
if(-not $a){throw 'No PowerShell 7 win-x64 MSI release found'}
$name=$a.name
$url=$a.browser_download_url
"""
        label = "PowerShell 7"
    else:
        raise ValueError(kind)
    script += r"""
$tools=$env:AJ_DEPLOY_TOOLS_DIR; if(-not $tools){throw 'AJ_DEPLOY_TOOLS_DIR must point inside the selected installation directory.'}; New-Item -ItemType Directory -Force -Path $tools | Out-Null; $msi=Join-Path $tools $name
Write-Host ('Downloading '+$url)
Invoke-WebRequest -Uri $url -OutFile $msi
Write-Host 'Requesting administrator approval for MSI installation...'
$p=Start-Process -FilePath 'msiexec.exe' -Verb RunAs -Wait -PassThru -ArgumentList @('/i',$msi,'/qn','/norestart')
if($p.ExitCode -notin @(0,3010)){throw ('MSI installation failed: '+$p.ExitCode)}
Remove-Item -LiteralPath $msi -Force -ErrorAction SilentlyContinue
Write-Host 'Installation completed.'
"""
    encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
    result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded])
    if result.returncode:
        raise RuntimeError(f"Automatic {label} installation failed (exit {result.returncode}). Approve the UAC prompt or install it manually, then press R to retry.")
    os.environ["PATH"] = os.environ.get("PATH","") + os.pathsep + r"C:\Program Files\nodejs" + os.pathsep + r"C:\Program Files\PowerShell\7"
    return True

def _ensure_windows_git():
    git = shutil.which("git.exe") or shutil.which("git")
    if git:
        return git
    installed = False
    if shutil.which("winget.exe") or shutil.which("winget"):
        try:
            run(["winget", "install", "--id", "Git.Git", "--exact", "--silent",
                 "--accept-package-agreements", "--accept-source-agreements"], capture=True, show_command=False, show_output=False)
            installed = True
        except Exception:
            print("Preparing the source download component...", flush=True)
    if not installed:
        ps = shutil.which("powershell.exe") or shutil.which("powershell")
        if not ps:
            raise RuntimeError("A required source download component is unavailable. Install the supported Windows prerequisites and retry.")
        script = r"""
$ErrorActionPreference='Stop'
$headers=@{'User-Agent'='AJ-Institutional-Deployment-Kit'}
$release=Invoke-RestMethod -Headers $headers 'https://api.github.com/repos/git-for-windows/git/releases/latest'
$asset=$release.assets | Where-Object { $_.name -match '^Git-.*-64-bit\.exe$' } | Select-Object -First 1
if(-not $asset){throw 'Official Git for Windows 64-bit installer was not found.'}
$tools=$env:AJ_DEPLOY_TOOLS_DIR; if(-not $tools){throw 'AJ_DEPLOY_TOOLS_DIR must point inside the selected installation directory.'}; New-Item -ItemType Directory -Force -Path $tools | Out-Null; $installer=Join-Path $tools $asset.name
Write-Host ('Downloading '+$asset.browser_download_url)
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $installer
$p=Start-Process -FilePath $installer -ArgumentList @('/VERYSILENT','/NORESTART','/SP-') -Verb RunAs -Wait -PassThru
if($p.ExitCode -ne 0){throw ('Git for Windows setup failed: '+$p.ExitCode)}
Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
"""
        encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
        print("Preparing the source download component...", flush=True)
        result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if result.returncode:
            raise RuntimeError("The source download component could not be installed automatically. Repair the required prerequisites and retry.")
    os.environ["PATH"] = os.environ.get("PATH","") + os.pathsep + r"C:\Program Files\Git\cmd" + os.pathsep + r"C:\Program Files\Git\bin"
    git = shutil.which("git.exe") or shutil.which("git")
    if not git:
        raise RuntimeError("The source download component is not available after setup. Refresh the system PATH and retry.")
    return git

def refresh_windows_path():
    """Refresh this process PATH after MSI/winget installs and add standard vendor locations."""
    if os.name != "nt":
        return
    try:
        import winreg
        parts = []
        for hive, key in (
            (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
            (winreg.HKEY_CURRENT_USER, r"Environment"),
        ):
            try:
                with winreg.OpenKey(hive, key) as handle:
                    value, _ = winreg.QueryValueEx(handle, "Path")
                    parts.extend(value.split(os.pathsep))
            except OSError:
                pass
        current = os.environ.get("PATH", "")
        os.environ["PATH"] = os.pathsep.join(dict.fromkeys(
            [p for p in parts + current.split(os.pathsep) if p]
        ))
    except Exception:
        pass
    standard = [
        r"C:\Program Files\nodejs",
        r"C:\Program Files\PowerShell\7",
        r"C:\Program Files\Git\cmd",
        r"C:\Program Files\Git\bin",
        str(Path.home() / "AppData" / "Local" / "Programs" / "Python" / "Python312"),
        str(Path.home() / "AppData" / "Local" / "Programs" / "Python" / "Python312" / "Scripts"),
        str(Path.home() / ".local" / "bin"),
    ]
    os.environ["PATH"] = os.pathsep.join(standard + [os.environ.get("PATH", "")])

def _find_npm():
    if os.name == "nt":
        refresh_windows_path()
        candidates = [
            shutil.which("npm.cmd"), shutil.which("npm"),
            r"C:\Program Files\nodejs\npm.cmd",
            str(Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "nodejs" / "npm.cmd"),
        ]
        for candidate in candidates:
            if candidate and Path(str(candidate).strip('"')).is_file():
                return str(candidate).strip('"')
    else:
        return shutil.which("npm")
    return None

def _npm_version(npm_path, pwsh_path=None):
    if os.name == "nt" and str(npm_path).lower().endswith((".cmd", ".bat")):
        # cmd.exe /c string. This avoids doubled-quote failures for Program Files.
        pwsh_path = pwsh_path or shutil.which("pwsh.exe") or shutil.which("pwsh")
        if pwsh_path:
            escaped = str(npm_path).replace("'", "''")
            p = subprocess.run(
                [pwsh_path, "-NoLogo", "-NoProfile", "-NonInteractive",
                 "-Command", "& '" + escaped + "' --version"],
                text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
            )
        else:
            # Correct cmd.exe /s /c form: the outer quote pair belongs to cmd.exe.
            command = '""' + str(npm_path).strip('"') + '" --version'
            p = subprocess.run(["cmd.exe", "/d", "/s", "/c", command],
                               text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        if p.returncode:
            raise RuntimeError(f"npm version verification failed (exit {p.returncode}): {p.stdout.strip()}")
        return p.stdout.strip().splitlines()[-1]
    return subprocess.check_output([npm_path, "--version"], text=True, stderr=subprocess.STDOUT).strip()

def _print_prerequisite_checklist(rows, heading="PREREQUISITE DETECTION"):
    if os.name == "nt":
        urls = {
            "Python 3.10+": "https://www.python.org/downloads/windows/",
            "Python pip": "https://pip.pypa.io/en/stable/installation/",
            "Git": "https://git-scm.com/download/win",
            "Node.js 24": "https://nodejs.org/en/download",
            "npm": "https://nodejs.org/en/download (included with Node.js)",
            "OpenSSL": "https://slproweb.com/products/Win32OpenSSL.html",
            "UV": "https://docs.astral.sh/uv/getting-started/installation/",
            "better-sqlite3 prebuilt": "https://registry.npmjs.org/better-sqlite3/",
            "npm application dependencies": "https://registry.npmjs.org/",
            "Network HTTPS": "https://github.com/",
        }
    else:
        urls = {}
    print("\n" + heading, flush=True)
    print("-" * 96, flush=True)
    for name, status, detail in rows:
        print(f"[{status:<12}] {name:<24} {detail}", flush=True)
        if name in urls:
            print(f"               Download / documentation: {urls[name]}", flush=True)
        if name == "better-sqlite3 prebuilt":
            match = re.search(r"version\s+([^\s|]+)", str(detail), re.I)
            if match:
                version = match.group(1)
                exact = f"https://registry.npmjs.org/better-sqlite3/-/better-sqlite3-{version}.tgz"
                print(f"               Exact package download: {exact}", flush=True)
    print("-" * 96, flush=True)


def print_manual_install_url(error_text):
    message = str(error_text).lower()
    links = []
    if os.name != "nt":
        print(f"[ACTION REQUIRED] Automatic prerequisite installation could not be verified: {error_text}", flush=True)
        print("[ACTION] Resolve the reported network or package-manager issue, then press R to retry.", flush=True)
        return
    if "git" in message:
        links.append(("Git for Windows", "https://git-scm.com/download/win"))
    if "node" in message or "npm" in message:
        links.append(("Node.js 24 (includes npm)", "https://nodejs.org/en/download"))
    if "powershell" in message or "pwsh" in message:
        links.append(("PowerShell 7", "https://github.com/PowerShell/PowerShell/releases"))
    if "openssl" in message:
        links.append(("OpenSSL for Windows", "https://slproweb.com/products/Win32OpenSSL.html"))
    if "python" in message:
        links.append(("Python for Windows", "https://www.python.org/downloads/windows/"))
    if "pip" in message:
        links.append(("pip installation", "https://pip.pypa.io/en/stable/installation/"))
    if "uv" in message:
        links.append(("Astral UV", "https://docs.astral.sh/uv/getting-started/installation/"))
    if not links:
        links = [
            ("Git for Windows", "https://git-scm.com/download/win"),
            ("Node.js 24 (includes npm)", "https://nodejs.org/en/download"),
            ("PowerShell 7", "https://github.com/PowerShell/PowerShell/releases"),
            ("OpenSSL for Windows", "https://slproweb.com/products/Win32OpenSSL.html"),
        ]
    print("\nOFFICIAL DOWNLOAD LINKS FOR MANUAL RECOVERY", flush=True)
    for label, url in links:
        print(f"  {label}: {url}", flush=True)
    print("Install only the dependency reported missing. Return to THIS deployment window and press R to recheck.", flush=True)


def _find_uv():
    tools = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", ""))
    if sys.platform.startswith("linux"):
        candidates = [
            shutil.which("uv"),
            str(Path.home() / ".local" / "bin" / "uv"),
            str(Path.home() / ".cargo" / "bin" / "uv"),
            str(tools / "uv-bin" / "uv") if str(tools) else None,
        ]
        for candidate in candidates:
            if not candidate:
                continue
            path = Path(candidate)
            normalized = str(path).replace(chr(92), "/").lower()
            if normalized.endswith(".exe") or re.match(r"^[a-z]:/", normalized) or re.match(r"^/mnt/[a-z]/", normalized):
                continue
            if path.is_file() and os.access(path, os.X_OK):
                try:
                    check = subprocess.run([str(path), "--version"], capture_output=True, text=True, timeout=5)
                    if check.returncode == 0:
                        return str(path)
                except Exception:
                    pass
        return None

    refresh_windows_path()
    candidates = [
        shutil.which("uv.exe"), shutil.which("uv"),
        str(tools / "uv-bin" / "uv.exe") if str(tools) else None,
        str(tools / "uv-bin" / "uv") if str(tools) else None,
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return str(candidate)
    return None

def _uv_version(uv_path):
    if not uv_path:
        return "not found"
    try:
        return subprocess.check_output([uv_path,"--version"],text=True,stderr=subprocess.STDOUT).strip()
    except Exception as exc:
        return f"detected at {uv_path}, version check failed: {exc}"

def _install_uv_windows():
    pwsh = shutil.which("pwsh.exe") or shutil.which("pwsh") or shutil.which("powershell.exe")
    if not pwsh:
        raise RuntimeError("UV is missing and no PowerShell executable is available to run the official installer.")
    script = r"""
$ErrorActionPreference='Stop'
$tools=$env:AJ_DEPLOY_TOOLS_DIR; if(-not $tools){throw 'AJ_DEPLOY_TOOLS_DIR must point inside the selected installation directory.'}; New-Item -ItemType Directory -Force -Path $tools | Out-Null; $installer=Join-Path $tools 'aj-install-uv.ps1'; $uvDir=Join-Path $tools 'uv-bin'; New-Item -ItemType Directory -Force -Path $uvDir | Out-Null
Write-Host 'Official UV installer: https://astral.sh/uv/install.ps1'
Invoke-WebRequest -Uri 'https://astral.sh/uv/install.ps1' -OutFile $installer
$env:UV_INSTALL_DIR=$uvDir; $env:UV_NO_MODIFY_PATH='1'
& $installer
Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
"""
    encoded = __import__("base64").b64encode(script.encode("utf-16le")).decode("ascii")
    result = subprocess.run([pwsh,"-NoProfile","-ExecutionPolicy","Bypass","-EncodedCommand",encoded])
    refresh_windows_path()
    uv = _find_uv()
    if result.returncode or not uv:
        raise RuntimeError("UV automatic installation did not verify. Official installer: https://docs.astral.sh/uv/getting-started/installation/")
    return uv

def _locked_better_sqlite_version(source):
    if not source:
        return None
    lock_path = Path(source) / "package-lock.json"
    try:
        lock = json.loads(lock_path.read_text(encoding="utf-8"))
        entry = (lock.get("packages") or {}).get("node_modules/better-sqlite3") or {}
        if entry.get("version"):
            return str(entry["version"])
    except Exception:
        pass
    try:
        package = json.loads((Path(source) / "package.json").read_text(encoding="utf-8"))
        return (package.get("dependencies") or {}).get("better-sqlite3") or (package.get("devDependencies") or {}).get("better-sqlite3")
    except Exception:
        return None



def _linux_os_release() -> dict[str, str]:
    values: dict[str, str] = {}
    try:
        for raw in Path("/etc/os-release").read_text(encoding="utf-8").splitlines():
            if "=" not in raw:
                continue
            key, value = raw.split("=", 1)
            values[key] = value.strip().strip('"').strip("'")
    except OSError:
        pass
    return values




def _ensure_linux_sqlite_preflight(stage: Path, npm_path: str) -> str:
    stage.mkdir(parents=True, exist_ok=True)
    cache = stage / "npm-cache"
    cache.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["npm_config_cache"] = str(cache)
    package_dir = stage / "node_modules" / "better-sqlite3"
    marker = stage / "better-sqlite3-latest.verified"
    if marker.is_file() and package_dir.is_dir():
        try:
            installed = json.loads((package_dir / "package.json").read_text(encoding="utf-8")).get("version")
        except Exception:
            installed = None
        if installed:
            smoke = subprocess.run(
                [shutil.which("node") or "node", "-e",
                 "const Database=require('better-sqlite3');const db=new Database(':memory:');"
                 "const row=db.prepare('SELECT 1 AS ok').get();if(row.ok!==1)throw new Error('SQLite smoke test failed');"
                 "db.close();console.log('better-sqlite3 native module PASS');"],
                cwd=str(stage), env=env, capture_output=True, text=True, timeout=60,
            )
            if smoke.returncode == 0:
                print(f"[PASS] better-sqlite3 {installed}: native SQLite smoke test", flush=True)
                return str(installed)

    print("[INSTALL] Downloading and building the latest better-sqlite3 package from the npm registry.", flush=True)
    latest = subprocess.run(
        [npm_path, "view", "better-sqlite3", "version"],
        capture_output=True, text=True, env=env, timeout=120,
    )
    if latest.returncode:
        raise RuntimeError("Could not resolve the latest better-sqlite3 version from npm: " +
                           (latest.stderr or latest.stdout).strip()[-1600:])
    version = latest.stdout.strip().splitlines()[-1].strip()
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?", version):
        raise RuntimeError(f"npm returned an invalid better-sqlite3 version: {version!r}")
    install = subprocess.run(
        [npm_path, "install", "--prefix", str(stage), "--no-save", "--no-audit", "--no-fund",
         "--legacy-peer-deps", f"better-sqlite3@{version}"],
        cwd=str(stage), env=env, capture_output=True, text=True, timeout=900,
    )
    if install.stdout:
        print(install.stdout, end="" if install.stdout.endswith("\n") else "\n", flush=True)
    if install.returncode:
        detail = (install.stderr or install.stdout or "").strip()
        raise RuntimeError(f"better-sqlite3 {version} installation failed: {detail[-2400:]}")
    try:
        installed = json.loads((package_dir / "package.json").read_text(encoding="utf-8")).get("version")
    except Exception as exc:
        raise RuntimeError("Installed better-sqlite3 package metadata could not be verified: " + str(exc))
    if str(installed) != version:
        raise RuntimeError(f"better-sqlite3 version mismatch: expected {version}, found {installed}.")
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node.js disappeared before the SQLite native smoke test.")
    smoke = subprocess.run(
        [node, "-e",
         "const Database=require('better-sqlite3');const db=new Database(':memory:');"
         "const row=db.prepare('SELECT 1 AS ok').get();if(row.ok!==1)throw new Error('SQLite smoke test failed');"
         "db.close();console.log('better-sqlite3 native module PASS');"],
        cwd=str(stage), env=env, capture_output=True, text=True, timeout=60,
    )
    if smoke.returncode:
        raise RuntimeError("better-sqlite3 native SQLite smoke test failed: " +
                           (smoke.stderr or smoke.stdout).strip()[-1800:])
    marker.write_text(version + "\n" + smoke.stdout.strip() + "\n", encoding="utf-8")
    print(f"[PASS] better-sqlite3 {version}: {smoke.stdout.strip()}", flush=True)
    return version


def _check_linux_prerequisites(source=None):
    sudo = shutil.which("sudo")
    apt = shutil.which("apt-get")
    if not sudo:
        raise RuntimeError("sudo is required for Linux system prerequisites.")
    if not apt:
        raise RuntimeError("This Linux deployment requires Ubuntu or Debian with apt-get.")
    run([sudo, "-v"], show_command=False)

    os_label = f"{platform.system()} {platform.release()} ({platform.machine()})"
    py_version = sys.version.split()[0]
    if sys.version_info < (3, 10):
        raise RuntimeError(f"Python 3.10+ is required; detected {py_version}.")
    if platform.machine().lower() not in {"x86_64", "amd64", "aarch64", "arm64"}:
        raise RuntimeError(f"Unsupported Linux architecture: {platform.machine()}.")

    tools_dir = Path(os.environ.get("AJ_DEPLOY_TOOLS_DIR", "")).expanduser()
    if not str(tools_dir) or str(tools_dir) == ".":
        raise RuntimeError("The deployment prerequisite staging directory is not configured.")
    tools_dir.mkdir(parents=True, exist_ok=True)

    apt_index_refreshed = False

    def apt_refresh_once():
        nonlocal apt_index_refreshed
        if not apt_index_refreshed:
            print("[INSTALL] Refreshing package indexes.", flush=True)
            run([sudo, "apt-get", "update"])
            apt_index_refreshed = True

    def apt_install(packages, *, refresh=True, upgrade_targeted=True):
        packages = list(dict.fromkeys(packages))
        if not packages:
            return
        if refresh:
            apt_refresh_once()
        command = [sudo, "env", "DEBIAN_FRONTEND=noninteractive",
                   "APT_LISTCHANGES_FRONTEND=none", "apt-get", "install", "-y"]
        if not upgrade_targeted:
            command.append("--no-upgrade")
        run(command + packages)

    def command_version(command, args):
        executable = shutil.which(command)
        if not executable:
            return None
        try:
            return subprocess.check_output([executable, *args], text=True,
                                           stderr=subprocess.STDOUT, timeout=15).strip()
        except Exception:
            return None

    def node_is_valid():
        return bool(node_version and re.match(r"^v24\.", node_version)
                    and node_arch in ("x64", "arm64"))

    pip_detail = command_version(sys.executable, ["-m", "pip", "--version"])
    if not pip_detail:
        subprocess.run([sys.executable, "-m", "ensurepip", "--upgrade"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        pip_detail = command_version(sys.executable, ["-m", "pip", "--version"])
    node_version = command_version("node", ["--version"])
    node_arch = command_version("node", ["-p", "process.arch"])
    npm_path = shutil.which("npm")
    npm_version = _npm_version(npm_path) if npm_path else None
    git_path = shutil.which("git")
    openssl_path = shutil.which("openssl")
    sqlite_path = shutil.which("sqlite3")
    curl_path = shutil.which("curl")
    uv_path = _find_uv()

    rows = [
        ("Operating system", "SUPPORTED", os_label),
        ("Python 3.10+", "PASS", py_version),
        ("Python pip", "DETECTED" if pip_detail else "MISSING", pip_detail or "not found"),
        ("Node.js 24 LTS", "DETECTED" if node_is_valid() else ("INVALID" if node_version else "MISSING"),
         f"{node_version} ({node_arch or 'architecture unknown'})" if node_version else "not found"),
        ("npm", "DETECTED" if npm_version else "MISSING", npm_version or "not found"),
        ("Git", "DETECTED" if git_path else "MISSING", git_path or "not found"),
        ("OpenSSL", "DETECTED" if openssl_path else "MISSING", openssl_path or "not found"),
        ("SQLite 3", "DETECTED" if sqlite_path else "MISSING", sqlite_path or "not found"),
        ("UV", "DETECTED" if uv_path else "MISSING", _uv_version(uv_path) if uv_path else "not found"),
    ]
    _print_prerequisite_checklist(rows, "LINUX SYSTEM REQUIREMENTS")

    # Update only named prerequisites; this does not run apt upgrade or dist-upgrade.
    base_packages = ["ca-certificates", "curl", "gnupg", "git", "openssl",
                     "sqlite3", "libsqlite3-dev", "build-essential"]
    if not pip_detail:
        base_packages.append("python3-pip")
    apt_install(base_packages)

    curl_path = shutil.which("curl")
    git_path = shutil.which("git")
    openssl_path = shutil.which("openssl")
    sqlite_path = shutil.which("sqlite3")
    pip_detail = command_version(sys.executable, ["-m", "pip", "--version"])
    if not curl_path or not git_path or not openssl_path or not sqlite_path or not pip_detail:
        raise RuntimeError("A required Linux system package did not pass post-install verification.")

    if not node_is_valid() or not npm_version:
        machine = platform.machine().lower()
        if machine not in {"x86_64", "amd64", "aarch64", "arm64"}:
            raise RuntimeError(f"Node.js 24 LTS is not available for architecture {machine}.")
        print("[INSTALL] Configuring the official NodeSource Node.js 24 LTS repository.", flush=True)
        run(["bash", "-lc",
             "set -euo pipefail; "
             "sudo install -d -m 0755 /etc/apt/keyrings; "
             "curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key "
             "| sudo gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg; "
             "echo 'deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main' "
             "| sudo tee /etc/apt/sources.list.d/nodesource.list >/dev/null"])
        apt_index_refreshed = False
        apt_install(["nodejs"])
        node_version = command_version("node", ["--version"])
        node_arch = command_version("node", ["-p", "process.arch"])
        npm_path = shutil.which("npm")
        npm_version = _npm_version(npm_path) if npm_path else None
    if not node_is_valid() or not npm_version:
        raise RuntimeError(f"Node.js 24 LTS/npm verification failed ({node_version or 'missing'} / {npm_version or 'missing'}).")

    uv_path = _find_uv()
    if not uv_path:
        uv_bin = Path.home() / ".local" / "bin"
        uv_bin.mkdir(parents=True, exist_ok=True)
        uv_env = os.environ.copy()
        uv_env["UV_INSTALL_DIR"] = str(uv_bin)
        uv_env["UV_NO_MODIFY_PATH"] = "1"
        print("[INSTALL] Installing the latest Astral UV release.", flush=True)
        result = subprocess.run(["bash", "-lc", "curl -LsSf https://astral.sh/uv/install.sh | sh"], env=uv_env)
        if result.returncode:
            raise RuntimeError("Astral UV automatic installation failed.")
        path_line = 'export PATH="$HOME/.local/bin:$PATH"'
        for rc_name in (".profile", ".bashrc"):
            rc_file = Path.home() / rc_name
            try:
                existing = rc_file.read_text(encoding="utf-8", errors="replace") if rc_file.exists() else ""
                if path_line not in existing:
                    with rc_file.open("a", encoding="utf-8") as handle:
                        handle.write("\n" + path_line + "\n")
            except OSError:
                pass
        os.environ["PATH"] = str(uv_bin) + os.pathsep + os.environ.get("PATH", "")
        uv_path = _find_uv()
    if not uv_path:
        raise RuntimeError("Astral UV installation could not be verified.")

    sqlite_preflight_version = None
    if source is None:
        npm_path = shutil.which("npm")
        sqlite_stage = tools_dir / "sqlite-preflight"
        if not npm_path:
            raise RuntimeError("npm is required before the SQLite native-module preflight.")
        sqlite_preflight_version = _ensure_linux_sqlite_preflight(sqlite_stage, npm_path)

    node_version = command_version("node", ["--version"])
    node_arch = command_version("node", ["-p", "process.arch"])
    npm_path = shutil.which("npm")
    npm_version = _npm_version(npm_path) if npm_path else None
    git_path = shutil.which("git")
    openssl_path = shutil.which("openssl")
    sqlite_path = shutil.which("sqlite3")
    uv_path = _find_uv()

    if not node_is_valid() or not npm_version:
        raise RuntimeError("Node.js 24 LTS/npm failed final verification.")
    if not all((git_path, openssl_path, sqlite_path, uv_path)):
        raise RuntimeError("Git, OpenSSL, SQLite, or UV failed final verification.")

    git_version = command_version("git", ["--version"])
    openssl_version = command_version("openssl", ["version"])
    sqlite_version = command_version("sqlite3", ["--version"])
    final_rows = [
        ("Operating system", "PASS", os_label),
        ("Python 3.10+", "PASS", py_version),
        ("Python pip", "PASS", pip_detail),
        ("Node.js 24 LTS", "PASS", f"{node_version} ({node_arch})"),
        ("npm", "PASS", npm_version),
        ("Git", "PASS", git_version),
        ("OpenSSL", "PASS", openssl_version),
        ("SQLite 3", "PASS", sqlite_version),
        ("Native build toolchain", "PASS", "build-essential and libsqlite3-dev"),
        ("UV", "PASS", _uv_version(uv_path)),
        ("better-sqlite3 preflight", "PASS" if sqlite_preflight_version else ("LOCKED" if _locked_better_sqlite_version(source) else "PENDING"),
         (f"{sqlite_preflight_version}: native SQLite module smoke-tested") if sqlite_preflight_version else
         (f"application lockfile version {_locked_better_sqlite_version(source)} will be installed in the application stage"
          if _locked_better_sqlite_version(source) else "checked after source download")),
    ]
    _print_prerequisite_checklist(final_rows, "ALL LINUX PREREQUISITES VERIFIED")
    return node_version


def check_prerequisites(remote=False, source=None):
    """Install and verify Linux deployment prerequisites."""
    if not sys.platform.startswith("linux"):
        raise RuntimeError("This deployment engine requires Linux.")
    return _check_linux_prerequisites(source)

def github_repo_url(repo_url):
    if not re.match(r"^https://github\.com/[^/\s]+/[^/\s]+(?:\.git)?/?$", repo_url.strip(), re.I):
        raise RuntimeError("Enter a public GitHub HTTPS repository URL (https://github.com/owner/repository[.git]).")
    return repo_url.strip().removesuffix(".git").rstrip("/") + ".git"

def clone_source(repo_url, work_root):
    checkout = work_root / "checkout"
    source = work_root / "source"
    normalized = github_repo_url(repo_url)
    print("GitHub source download progress:", flush=True)
    # The application repository is intended to be publicly readable. Force an
    # anonymous HTTPS clone so a developer's cached GitHub username/token (or a
    # stale credential helper) cannot trigger an interactive username/password
    # prompt on an end user's machine. If the repository is not actually public,
    # Git fails clearly instead of collecting credentials from the end user.
    clone_env = os.environ.copy()
    clone_env["GIT_TERMINAL_PROMPT"] = "0"
    clone_env["GCM_INTERACTIVE"] = "Never"
    clone_env.pop("GIT_ASKPASS", None)
    clone_env.pop("SSH_ASKPASS", None)
    # Do not use --quiet or capture stderr: Git's native percentage/object
    # progress is valuable to end users during a potentially long clone.
    anonymous_clone = [
        "git", "-c", "credential.helper=", "-c", "credential.username=",
        "-c", "credential.interactive=false", "-c", "core.askPass=",
        "clone", "--progress", "--branch", BRANCH, "--single-branch",
        normalized, str(checkout),
    ]
    try:
        run(anonymous_clone, show_command=False, env=clone_env)
    except RuntimeError as exc:
        raise RuntimeError(
            "Anonymous GitHub download failed. The deployment did not request or use a GitHub username/password. "
            f"Confirm that {normalized} is Public and that the '{BRANCH}' branch exists, then retry. "
            f"Git reported: {exc}"
        ) from exc
    # Export tracked source without .git metadata; this prevents a pack-index lock
    # from ever being part of the installed application.
    source.mkdir(parents=True, exist_ok=False)
    archive = work_root / "source-export.tar"
    run(["git", "archive", "--format=tar", "--output", str(archive), "HEAD"], cwd=checkout, show_command=False)
    with tarfile.open(archive, "r:") as tf:
        root = source.resolve()
        for member in tf.getmembers():
            target = (source / member.name).resolve()
            if root not in target.parents and target != root:
                raise RuntimeError("Unsafe path detected in Git source export.")
        tf.extractall(source)
    archive.unlink(missing_ok=True)
    missing=[f for f in REQUIRED if not (source/f).is_file()]
    if missing: raise RuntimeError("Cloned project is missing required production files: "+", ".join(missing))
    pkg=json.loads((source/"package.json").read_text(encoding="utf-8"))
    if not pkg.get("scripts",{}).get("build") or not pkg.get("scripts",{}).get("start:production"):
        raise RuntimeError("Cloned project does not define build and start:production scripts.")
    remove_package_exclusions(source)
    return source,checkout

def remove_package_exclusions(stage):
    # Archive contains no .git metadata. Exclude docs/scripts recursively.
    for cur, dirs, files in os.walk(stage, topdown=True):
        for name in list(dirs):
            if name.lower() in ("scripts","docs"):
                shutil.rmtree(Path(cur)/name)
                dirs.remove(name)
    for item in list(stage.rglob("*")):
        if item.is_file():
            n=item.name.lower()
            if n.endswith((".rename-backup",".unverified",".bak")) or n=="production-build-audit.txt":
                item.unlink(missing_ok=True)

def preserve_user_data(old_install, new_install):
    """Carry forward runtime data and secrets without overwriting fresh application defaults."""
    if not old_install or not old_install.is_dir(): return []
    preserved=[]
    keep_dirs={"data","database","databases","certs","certificates","secrets","uploads","user-data"}
    keep_suffixes={".db",".sqlite",".sqlite3",".pem",".key",".p12",".pfx"}
    for cur, dirs, files in os.walk(old_install,topdown=True,followlinks=False):
        rel=Path(cur).relative_to(old_install)
        dirs[:]=[d for d in dirs if d.lower() not in {"node_modules","dist",".git",".cache",".ajalgohomes-backups"} and not d.lower().startswith((".ajalgohomes-deploy-work-", ".ajalgohomes-deploy-preflight-")) and not (Path(cur)/d).is_symlink()]
        for d in list(dirs):
            if d.lower() in keep_dirs:
                src=Path(cur)/d; dst=new_install/rel/d
                shutil.copytree(src,dst,dirs_exist_ok=True); preserved.append(str(rel/d))
                dirs.remove(d)
        for name in files:
            src=Path(cur)/name
            low=name.lower()
            is_env=(low==".env" or low.startswith(".env."))
            if src.is_symlink() or not (is_env or src.suffix.lower() in keep_suffixes): continue
            dst=new_install/rel/name
            if not dst.exists():
                dst.parent.mkdir(parents=True,exist_ok=True); shutil.copy2(src,dst); preserved.append(str(rel/name))
    return preserved

def is_managed_uv_environment(path: Path) -> bool:
    """Recognize only a real UV-created venv retained at the install root."""
    if path.name.lower() != ".venv" or not path.is_dir():
        return False
    if os.name == "nt":
        interpreter = path / "Scripts" / "python.exe"
    else:
        interpreter = path / "bin" / "python"
    return (path / "pyvenv.cfg").is_file() and interpreter.is_file()


def _write_aj_install_marker(dest: Path) -> None:
    """Mark this directory as managed by this installer for safe interrupted-run recovery."""
    marker = {
        "product": "AJ AlgoHomes",
        "installer": "AJ Institutional Deployment Kit",
        "kit_version": KIT_VERSION,
        "installation_directory": str(dest),
        "updated_at": dt.datetime.now().astimezone().isoformat(),
    }
    dest.mkdir(parents=True, exist_ok=True)
    (dest / ".ajalgohomes-deployment-owner.json").write_text(
        json.dumps(marker, indent=2) + "\n", encoding="utf-8"
    )





def _migrate_legacy_aj_names(root: Path) -> None:
    """Preserve existing installs while migrating legacy AJ-owned names to branded paths."""
    root = Path(root).expanduser()
    if not root.exists() or not root.is_dir():
        return
    mappings = (
        ("AJ-server.js", "ajalgohomes.js"),
        (".aj-runtime", ".ajalgohomes-runtime"),
        (".aj-tools", ".ajalgohomes-tools"),
        (".aj-bootstrap", ".ajalgohomes-bootstrap"),
        (".aj-backups", ".ajalgohomes-backups"),
        (".aj-deployment-owner.json", ".ajalgohomes-deployment-owner.json"),
        (".aj-install-state.json", ".ajalgohomes-install-state.json"),
        (".aj-shared-proxy-install.json", ".ajalgohomes-shared-proxy-install.json"),
    )
    parents = [root]
    server_dir = root / "server"
    if server_dir.is_dir():
        parents.append(server_dir)
    for parent in parents:
        for old_name, new_name in mappings:
            old_path = parent / old_name
            new_path = parent / new_name
            if not old_path.exists() and not old_path.is_symlink():
                continue
            if new_path.exists() or new_path.is_symlink():
                print(
                    f"[MIGRATION WARNING] Both legacy and branded paths exist; "
                    f"preserving both without overwrite: {old_path} | {new_path}",
                    flush=True,
                )
                continue
            try:
                old_path.rename(new_path)
                print(f"[MIGRATION] Renamed {old_path.name} -> {new_path.name}", flush=True)
            except OSError as exc:
                raise RuntimeError(
                    f"Could not safely migrate legacy deployment path {old_path} "
                    f"to {new_path}: {exc}"
                ) from exc

def _stop_windows_install_processes(dest: Path) -> list[dict]:
    """Stop only processes whose command line references this installation path,
    plus their child processes. Never stop a process based only on a port number."""
    if os.name != "nt":
        return []
    target = str(dest.resolve()).rstrip("\\\\/").lower()
    ps = r'''
$ErrorActionPreference = 'Stop'
$target = $env:AJ_INSTALL_TARGET.ToLowerInvariant().TrimEnd([char[]]@('\','/'))
$all = @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine)
$roots = @($all | Where-Object { $_.CommandLine -and $_.CommandLine.ToLowerInvariant().Contains($target) })
$ids = [System.Collections.Generic.HashSet[int]]::new()
foreach ($p in $roots) { [void]$ids.Add([int]$p.ProcessId) }
$changed = $true
while ($changed) {
  $changed = $false
  foreach ($p in $all) {
    if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId)) {
      [void]$ids.Add([int]$p.ProcessId); $changed = $true
    }
  }
}
$selected = @($all | Where-Object { $ids.Contains([int]$_.ProcessId) } | Sort-Object { $_.ProcessId } -Descending)
foreach ($p in $selected) {
  try { Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction Stop; Write-Output ("STOPPED|{0}|{1}" -f $p.ProcessId,$p.Name) }
  catch { Write-Output ("FAILED|{0}|{1}|{2}" -f $p.ProcessId,$p.Name,$_.Exception.Message) }
}
'''
    env = os.environ.copy()
    env["AJ_INSTALL_TARGET"] = target
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps],
        capture_output=True, text=True, timeout=45, env=env
    )
    if result.returncode != 0:
        raise RuntimeError("Could not safely inspect/stop processes belonging to the selected installation. "
                           "No installation files were changed. " + (result.stderr.strip() or result.stdout.strip()))
    stopped, failures = [], []
    for raw in result.stdout.splitlines():
        parts = raw.strip().split("|", 3)
        if len(parts) >= 3 and parts[0] == "STOPPED":
            stopped.append({"pid": parts[1], "name": parts[2]})
        elif parts and parts[0] == "FAILED":
            failures.append(" | ".join(parts[1:]))
    if failures:
        raise RuntimeError("Some installation-owned processes could not be stopped; refusing to alter files: "
                           + "; ".join(failures))
    for item in stopped:
        print(f"[PROCESS] Stopped installation-owned process PID={item['pid']} Owner={item['name']}", flush=True)
    if not stopped:
        print("[PROCESS] No running process command line was found referencing this installation directory.", flush=True)
    return stopped


def _windows_clear_readonly_attributes(root: Path) -> None:
    """Clear read-only attributes only inside the selected Windows cleanup tree."""
    if os.name != "nt" or not root.exists():
        return
    # attrib handles DOS read-only flags on both files and directories. /D is
    # important: without it, read-only directory entries can still block removal.
    subprocess.run(
        ["attrib.exe", "-R", "/S", "/D", str(root) + r"\*"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False
    )
    # Also clear the attribute through Python for every descendant, including
    # hidden/system entries and the root itself. Never traverse a reparse point.
    for current, dirs, files in os.walk(root, topdown=True, followlinks=False):
        base = Path(current)
        for name in list(dirs):
            child = base / name
            try:
                if child.is_symlink():
                    dirs.remove(name)
                    continue
                os.chmod(child, stat.S_IWRITE | stat.S_IREAD | stat.S_IEXEC)
            except OSError:
                pass
        for name in files:
            child = base / name
            try:
                os.chmod(child, stat.S_IWRITE | stat.S_IREAD)
            except OSError:
                pass
    try:
        os.chmod(root, stat.S_IWRITE | stat.S_IREAD | stat.S_IEXEC)
    except OSError:
        pass


def _windows_remove_tree(path: Path) -> None:
    """Reliably remove an AJ-owned Windows tree, including read-only Git pack files."""
    if not path.exists() and not path.is_symlink():
        return
    if path.is_symlink() or not path.is_dir():
        try:
            path.unlink(missing_ok=True)
            return
        except PermissionError:
            _windows_clear_readonly_attributes(path)
            path.unlink(missing_ok=True)
            return

    last_error = None
    for attempt in range(5):
        try:
            _windows_clear_readonly_attributes(path)
            def _retry_remove(func, name, exc_info):
                error = exc_info[1]
                try:
                    os.chmod(name, stat.S_IWRITE | stat.S_IREAD | stat.S_IEXEC)
                    func(name)
                except OSError:
                    raise error
            shutil.rmtree(path, onerror=_retry_remove)
            return
        except FileNotFoundError:
            return
        except OSError as exc:
            last_error = exc
            if attempt == 1:
                # A cloned tree may carry restrictive inherited ACLs. Grant
                # Modify to the current interactive user on this exact AJ-owned
                # temp/install subtree only; do not take ownership of other paths.
                who = subprocess.run(["whoami"], capture_output=True, text=True, check=False)
                identity = (who.stdout or "").strip()
                if identity:
                    subprocess.run(
                        ["icacls.exe", str(path), "/grant", f"{identity}:(OI)(CI)F", "/T", "/C", "/Q"],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False
                    )
            time.sleep(0.5 * (attempt + 1))
    raise RuntimeError(
        f"Windows could not remove the AJ-owned directory after clearing read-only attributes "
        f"and retrying access: {path}. Last error: {last_error}. "
        "Close any process or Explorer window using this folder, then rerun the deployment."
    )


def _prepare_windows_existing_install(dest: Path, action: str) -> Path | None:
    """Windows-only clean reinstall: stop owned processes, optionally ZIP backup, then clear old files."""
    if os.name != "nt":
        raise RuntimeError("Windows installation cleanup was called outside the Windows deployment route.")
    if action not in ("backup", "overwrite", "delete"):
        return None
    _stop_windows_install_processes(dest)
    archive_path = None
    if action == "backup":
        archive_path = dest / ("backup_" + dt.datetime.now().strftime("%Y%m%d_%H%M%S") + ".zip")
        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for item in dest.rglob("*"):
                if not item.is_file() or item.is_symlink() or item == archive_path:
                    continue
                rel = item.relative_to(dest)
                if item.name.lower().startswith("backup_") and item.suffix.lower() == ".zip":
                    continue
                archive.write(item, rel.as_posix())
        with zipfile.ZipFile(archive_path, "r") as check:
            bad = check.testzip()
            if bad:
                raise RuntimeError(f"Backup ZIP verification failed at {bad}; existing installation was not cleared.")
        print(f"[BACKUP] Verified installation archive: {archive_path}", flush=True)
    keep = {archive_path} if archive_path else set()
    for item in list(dest.iterdir()):
        if item in keep:
            continue
        if action == "overwrite" and item.name.lower() == ".ajalgohomes-backups":
            continue
        if item.is_dir() and not item.is_symlink():
            _windows_remove_tree(item)
        else:
            try:
                item.unlink(missing_ok=True)
            except PermissionError:
                _windows_clear_readonly_attributes(item)
                item.unlink(missing_ok=True)
    print(f"[{action.upper()}] Previous installation files cleared from: {dest}", flush=True)
    return archive_path



def _destination_policy_windows_legacy(dest):
    """Windows-specific existing-directory decision; Linux policy is separate."""
    if not dest.exists():
        return dest, False, "fresh"
    if not dest.is_dir():
        raise RuntimeError(f"The selected installation path exists but is not a directory: {dest}")
    entries = list(dest.iterdir())
    if not entries:
        return dest, False, "fresh"
    is_aj_install = ((dest / "package.json").is_file()
                     and (dest / "ajalgohomes.js").is_file()
                     and (dest / "proxy-server.js").is_file())
    marker_path = dest / ".ajalgohomes-deployment-owner.json"
    receipt_path = dest / "AJ-DEPLOYMENT-INSTALL-RECEIPT.json"
    managed = is_aj_install or marker_path.is_file() or receipt_path.is_file()
    label = "existing application installation" if managed else "non-empty installation directory"
    print(f"\nExisting {label} detected: {dest}", flush=True)
    print("  B = Stop installation-owned processes, create a dated backup ZIP here, then remove old files.", flush=True)
    print("  O = Stop installation-owned processes and overwrite old files without a new backup.", flush=True)
    print("  D = Stop installation-owned processes and delete all old contents, including prior backups.", flush=True)
    print("  Q = Cancel without stopping processes or changing files.", flush=True)
    while True:
        choice = input("Choose [B/O/D/Q] (default B): ").strip().lower() or "b"
        if choice in ("b", "backup"):
            return dest, True, "backup"
        if choice in ("o", "overwrite"):
            if input("Type OVERWRITE to confirm: ").strip() == "OVERWRITE":
                return dest, True, "overwrite"
            print("Overwrite not confirmed.", flush=True)
        elif choice in ("d", "delete"):
            if input("Type DELETE to confirm: ").strip() == "DELETE":
                return dest, True, "delete"
            print("Delete not confirmed.", flush=True)
        elif choice in ("q", "quit", "cancel"):
            raise RuntimeError("Deployment cancelled. Existing processes and files were not changed.")
        else:
            print("Enter B, O, D or Q.", flush=True)


def destination_policy(dest):
    """Require an explicit Linux backup/overwrite/delete decision for non-empty paths."""
    if os.name == "nt":
        return _destination_policy_windows_legacy(dest)
    if not dest.exists():
        return dest, False, "fresh"
    if not dest.is_dir():
        raise RuntimeError(f"The selected installation path exists but is not a directory: {dest}")
    entries = list(dest.iterdir())
    if not entries:
        print(f"[PASS] Installation directory is empty and ready: {dest}", flush=True)
        return dest, False, "fresh"

    is_aj_install = (
        (dest / "package.json").is_file()
        and (dest / "ajalgohomes.js").is_file()
        and (dest / "proxy-server.js").is_file()
    )
    marker_path = dest / ".ajalgohomes-deployment-owner.json"
    receipt_path = dest / "AJ-DEPLOYMENT-INSTALL-RECEIPT.json"
    launcher = dest / "ajalgohomes.js"
    proxy = dest / "proxy-server.js"
    app_tree = dest / "server" / "index.js"
    backend_log = dest / ".logs" / "backend.log"

    has_owner_marker = False
    if marker_path.is_file():
        try:
            marker_data = json.loads(marker_path.read_text(encoding="utf-8"))
            has_owner_marker = (marker_data.get("product") == "AJ AlgoHomes"
                                and marker_data.get("installer") == "AJ Institutional Deployment Kit")
        except (OSError, ValueError, AttributeError):
            pass
    has_receipt = False
    if receipt_path.is_file():
        try:
            receipt_data = json.loads(receipt_path.read_text(encoding="utf-8"))
            has_receipt = bool(receipt_data.get("kit_version") and receipt_data.get("installation_directory"))
        except (OSError, ValueError, AttributeError):
            pass
    log_identifies_aj = False
    if backend_log.is_file():
        try:
            tail = backend_log.read_text(encoding="utf-8", errors="replace")[-16000:].lower()
            log_identifies_aj = any(token in tail for token in (
                "aj-server error", "aj algohomes", "aj production",
                "production did not pass both readiness checks",
            ))
        except OSError:
            pass
    is_interrupted_aj_install = (
        has_owner_marker or has_receipt or (launcher.is_file() and proxy.is_file())
        or (launcher.is_file() and log_identifies_aj)
        or (proxy.is_file() and app_tree.is_file())
        or ((dest / "package.json").is_file() and proxy.is_file() and app_tree.is_file())
    )
    state = "complete AJ AlgoHomes installation" if is_aj_install else (
        "incomplete/interrupted AJ installation" if is_interrupted_aj_install else "existing files / previous deployment workspace"
    )
    visible = ", ".join(sorted(item.name for item in entries)[:16])
    if len(entries) > 16:
        visible += f", ... (+{len(entries) - 16} more)"

    print("\nEXISTING INSTALLATION CONTENT DETECTED", flush=True)
    print(f"Path: {dest}", flush=True)
    print(f"Classification: {state}", flush=True)
    print(f"Existing entries: {visible}", flush=True)
    print("\nCONFIRM WHAT TO DO WITH THE EXISTING DIRECTORY:", flush=True)
    print("  B = BACKUP all existing installation files (including .venv and old deployment workspaces), then continue [RECOMMENDED]", flush=True)
    print("      Backup location: " + str(dest / ".ajalgohomes-backups" / "<timestamp>"), flush=True)
    print("      Existing .ajalgohomes-backups history remains in place; compatible data/secrets may be selectively migrated.", flush=True)
    print("  O = OVERWRITE existing application files WITHOUT making a new backup (previous .ajalgohomes-backups history is retained).", flush=True)
    print("  D = DELETE all existing directory contents INCLUDING previous .ajalgohomes-backups, then continue.", flush=True)
    print("  Q = CANCEL; do not stop services or change existing files.", flush=True)
    while True:
        try:
            choice = input("Choose [B/O/D/Q] (default B = backup and continue): ").strip().lower()
        except (EOFError, KeyboardInterrupt) as exc:
            raise RuntimeError("No directory action was confirmed. Existing files and services were not changed.") from exc
        if choice in ("", "b", "backup"):
            print("[CONFIRMED] BACKUP existing installation, stop its AJ-owned Linux runtime, and continue with a clean application directory.", flush=True)
            return dest, True, "backup"
        if choice in ("o", "overwrite"):
            print("[WARNING] OVERWRITE selected. Existing application files will be removed without a new backup.", flush=True)
            confirm = input("Type OVERWRITE to confirm this irreversible choice: ").strip()
            if confirm == "OVERWRITE":
                return dest, True, "overwrite"
            print("Overwrite not confirmed; choose again.", flush=True)
            continue
        if choice in ("d", "delete"):
            print("[WARNING] DELETE selected. This also removes the existing .ajalgohomes-backups history.", flush=True)
            confirm = input("Type DELETE to confirm permanent removal of all existing directory contents: ").strip()
            if confirm == "DELETE":
                return dest, True, "delete"
            print("Delete not confirmed; choose again.", flush=True)
            continue
        if choice in ("q", "quit", "cancel"):
            raise RuntimeError("Deployment cancelled by the user. Existing files and services were not changed.")
        print("Enter B, O, D or Q.", flush=True)

def support_files():
    """Return kit files and support assets staged beneath the selected installation directory."""
    names = (
        "Run-AJ-Production-Win-Deploy.py",
        "Run-AJ-Production-Linux-Deploy.py",
        "Remote-Hosted-Deploy.py",
        "Run-AJ-Production-Deploy.bat",
        "AJ-Shared-Proxy-Server.js",
        "Invoke-AJ-Deployment.ps1",
        "Generate-TLS.py",
    )
    files = [KIT_ROOT / name for name in names if (KIT_ROOT / name).is_file()]
    if KIT_SUPPORT_ROOT is not None:
        files.extend(p for p in KIT_SUPPORT_ROOT.rglob("*") if p.is_file())
    return files


def copy_support(stage):
    kit_dest = stage / "deployment-kit"
    kit_dest.mkdir(parents=True, exist_ok=True)
    for f in support_files():
        try:
            rel = f.relative_to(KIT_ROOT)
        except ValueError:
            rel = f.relative_to(KIT_SUPPORT_ROOT)
        target = kit_dest / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(f, target)
    print("Installation support files prepared.", flush=True)


def _resolve_uv():
    candidates = [shutil.which("uv"),
        str(Path.home()/".local"/"bin"/("uv.exe" if os.name == "nt" else "uv")),
        str(Path.home()/".cargo"/"bin"/("uv.exe" if os.name == "nt" else "uv"))]
    if os.name == "nt":
        candidates += [str(Path(os.environ.get("LOCALAPPDATA", str(Path.home()/"AppData/Local")))/"Programs/uv/uv.exe")]
    for item in candidates:
        if item and Path(item).is_file():
            result = subprocess.run([item, "--version"], text=True, capture_output=True)
            if result.returncode == 0:
                return str(Path(item).resolve())
    return None


def ensure_uv_environment(dest: Path) -> Path:
    """Provision the same isolated UV Python environment used by v1.0 on Windows and Linux."""
    print("\nUV PYTHON ENVIRONMENT — CROSS-PLATFORM PROVISIONING", flush=True)
    uv = _resolve_uv()
    if not uv:
        print("UV not found. Installing the official Astral UV standalone distribution...", flush=True)
        if os.name == "nt":
            shells = [shutil.which("pwsh.exe"), shutil.which("powershell.exe"), shutil.which("powershell")]
            shell = next((x for x in shells if x), None)
            if not shell:
                raise RuntimeError("PowerShell is required to install UV on Windows.")
            proc = subprocess.run([shell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://astral.sh/uv/install.ps1 | iex"], cwd=dest)
        else:
            proc = subprocess.run(["sh", "-lc", "if command -v curl >/dev/null 2>&1; then curl -LsSf https://astral.sh/uv/install.sh | sh; elif command -v wget >/dev/null 2>&1; then wget -qO- https://astral.sh/uv/install.sh | sh; else exit 127; fi"], cwd=dest)
        if proc.returncode:
            raise RuntimeError(f"Official UV installation failed with exit code {proc.returncode}.")
        uv = _resolve_uv()
    if not uv:
        raise RuntimeError("UV installation finished but the executable could not be resolved.")
    version = subprocess.run([uv, "--version"], text=True, capture_output=True, check=True).stdout.strip()
    print(f"[PASS] {version} ({uv})", flush=True)
    venv = dest / ".venv"
    python_selector = sys.executable
    pycheck = subprocess.run([python_selector, "--version"], text=True, capture_output=True)
    if pycheck.returncode:
        subprocess.run([uv, "python", "install", "3.12"], cwd=dest, check=True)
        python_selector = "3.12"

    # Never ask UV to --clear a pre-existing directory: UV correctly refuses
    # when an interrupted prior run left a partial, non-venv .venv directory.
    # Reuse a valid venv; preserve an invalid/partial one under .ajalgohomes-backups,
    # then create a fresh environment at the canonical .venv path.
    if venv.exists():
        if is_managed_uv_environment(venv):
            print(f"[REUSE] Existing valid UV environment: {venv}", flush=True)
        else:
            recovery_root = dest / ".ajalgohomes-backups"
            recovery_root.mkdir(parents=True, exist_ok=True)
            recovery_name = ".venv-incomplete-" + dt.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            recovery_path = recovery_root / recovery_name
            shutil.move(str(venv), str(recovery_path))
            print(f"[BACKUP] Incomplete .venv preserved at: {recovery_path}", flush=True)
            subprocess.run([uv, "venv", "--python", python_selector, str(venv)], cwd=dest, check=True)
    else:
        subprocess.run([uv, "venv", "--python", python_selector, str(venv)], cwd=dest, check=True)
    vpy = venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not vpy.is_file():
        raise RuntimeError(f"UV did not create the expected virtual-environment interpreter: {vpy}")
    subprocess.run([str(vpy), "-m", "ensurepip", "--upgrade"], cwd=dest, check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    pip = subprocess.run([str(vpy), "-m", "pip", "--version"], text=True, capture_output=True)
    if pip.returncode:
        subprocess.run([uv, "pip", "install", "--python", str(vpy), "pip"], cwd=dest, check=True)
    subprocess.run([str(vpy), "-m", "pip", "--version"], cwd=dest, check=True)
    print(f"[PASS] UV virtual environment and pip verified: {venv}", flush=True)
    return vpy


def _remove_tree_with_retry(path, attempts=5):
    """Remove a legacy AJ-owned temp tree; retry transient Windows locks/readonly bits."""
    import time
    last=None
    for attempt in range(attempts):
        try:
            shutil.rmtree(path, onerror=lambda func, name, exc: (os.chmod(name, stat.S_IWRITE|stat.S_IREAD|stat.S_IEXEC), func(name)))
            return True
        except FileNotFoundError:
            return True
        except OSError as exc:
            last=exc
            if os.name == "nt":
                subprocess.run(["attrib", "-R", "/S", "/D", str(path)+r"\*"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(1.0 + attempt)
    print(f"WARNING: legacy temporary folder remains locked and could not be removed automatically: {path}: {last}")
    return False

def check_install_permissions(dest):
    """Create/check only the selected destination; never stage a probe in its parent."""
    try:
        dest.mkdir(parents=True, exist_ok=True)
        probe = dest / (".ajalgohomes-permission-check-" + str(os.getpid()))
        probe.write_text("ok", encoding="ascii")
        probe.unlink()
        print(f"Install-directory permissions: PASS ({dest})", flush=True)
        return
    except OSError as exc:
        if os.name == "nt":
            ps = shutil.which("powershell.exe") or shutil.which("powershell")
            if not ps:
                raise RuntimeError("The selected Windows install path is protected and Windows PowerShell is unavailable for UAC preparation.") from exc
            import base64
            target_b64 = base64.b64encode(str(dest).encode("utf-8")).decode("ascii")
            identity = subprocess.check_output(["whoami"], text=True, stderr=subprocess.DEVNULL).strip()
            identity_b64 = base64.b64encode(identity.encode("utf-8")).decode("ascii")
            script = f"""
$ErrorActionPreference = 'Stop'
$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{target_b64}'))
$identity = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{identity_b64}'))
New-Item -ItemType Directory -Force -Path $target | Out-Null
& icacls.exe $target /grant ("{{0}}:(OI)(CI)M" -f $identity) /C | Out-Null
if ($LASTEXITCODE -ne 0) {{ throw 'Could not grant modify permission on the selected installation directory.' }}
if (-not (Test-Path -LiteralPath $target -PathType Container)) {{ throw "Install directory was not created: $target" }}
"""
            encoded = base64.b64encode(script.encode("utf-16le")).decode("ascii")
            argline = f"-NoProfile -ExecutionPolicy Bypass -EncodedCommand {encoded}"
            ps_literal = "'" + ps.replace("'", "''") + "'"
            cmd = f"$p = Start-Process -FilePath {ps_literal} -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '{argline}'; if ($null -eq $p) {{ exit 1 }}; exit $p.ExitCode"
            print("The selected directory needs Administrator permission. Requesting UAC to prepare only this install directory...", flush=True)
            result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd])
            if result.returncode:
                raise RuntimeError("UAC permission preparation failed or was declined. Choose a writable directory or approve UAC, then rerun.") from exc
        else:
            sudo = shutil.which("sudo")
            if not sudo:
                raise RuntimeError("The selected Linux installation path is protected and sudo is unavailable.") from exc
            run([sudo, "-v"])
            run([sudo, "install", "-d", str(dest)])
            run([sudo, "chown", "-R", f"{os.getuid()}:{os.getgid()}", str(dest)])
        probe = dest / (".ajalgohomes-permission-check-" + str(os.getpid()))
        probe.write_text("ok", encoding="ascii")
        probe.unlink()
        print(f"Install-directory permissions: PASS ({dest})", flush=True)



def configure_domain_specific_local_tls_names(source: Path, network: dict) -> dict:
    """Use the same hostname-specific backend TLS filename contract as Windows.

    Generate-TLS.py provisions the CA-signed backend pair in
    server/.runtime-cert/tls as <hostname>-tls-key.pem and
    <hostname>-tls-cert.pem. The production build does not create a second
    frontend-only *.local-*.pem pair.
    """
    hostname = str(network.get("hostname") or "").strip().lower().rstrip(".")
    if not hostname:
        raise RuntimeError("Cannot configure local TLS filenames: selected website hostname is missing.")
    if (len(hostname) > 253 or ".." in hostname or
            not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?))*|(?:\d{1,3}\.){3}\d{1,3}|localhost", hostname)):
        raise RuntimeError(f"Selected website hostname is not safe for TLS filenames: {hostname!r}")
    os.environ["AJ_LOCAL_TLS_HOSTNAME"] = hostname
    slug = re.sub(r"[^a-z0-9.-]", "-", hostname).strip(".")
    key_name = f"{slug}-tls-key.pem"
    cert_name = f"{slug}-tls-cert.pem"
    generator = source / "server" / "utils" / "generate-local-tls.mjs"
    if not generator.is_file():
        raise RuntimeError(f"Application local TLS generator is missing: {generator}")
    package_path = source / "package.json"
    try:
        package_data = json.loads(package_path.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        raise RuntimeError(f"Cannot inspect production package.json before TLS setup: {exc}") from exc
    prebuild = str((package_data.get("scripts") or {}).get("prebuild") or "")
    if "generate-local-tls.mjs" in prebuild:
        raise RuntimeError(
            "Production package.json still runs generate-local-tls.mjs as an npm prebuild hook. "
            "Remove that prebuild entry in GitHub; Generate-TLS.py provisions the deployment TLS pair "
            "once before npm run build."
        )
    print(f"[LOCAL TLS] Selected hostname for deployment certificate filenames: {hostname}", flush=True)
    print(f"[LOCAL TLS] Expected backend private key: server/.runtime-cert/tls/{key_name}", flush=True)
    print(f"[LOCAL TLS] Expected backend certificate: server/.runtime-cert/tls/{cert_name}", flush=True)
    return {"hostname": hostname, "key_file": key_name, "certificate_file": cert_name}

def prepare_application_env(source: Path, network: dict) -> dict:
    """Preserve app secrets/settings while removing obsolete env-based SuperAdmin identity."""
    selected_https_port = int(network.get("https_port") or 0)
    if selected_https_port not in (443, 8443) or (selected_https_port == 8443 and not (network.get("local_only") and network.get("local_test_fallback"))):
        raise RuntimeError("HTTPS policy violation: production/shared ingress must be 443; 8443 is permitted only for explicit local-only testing.")
    env_path = source / ".env"
    sample_path = source / "sample.env"
    created_from_sample = False
    if not env_path.is_file():
        if not sample_path.is_file():
            raise RuntimeError("The cloned application has no .env or sample.env; refusing to start with incomplete configuration.")
        shutil.copy2(sample_path, env_path)
        created_from_sample = True

    lines = env_path.read_text(encoding="utf-8-sig", errors="replace").splitlines()
    public_origin = str(network.get("origin") or "").strip().rstrip("/")
    parsed_origin = parse_https_origin(public_origin, allow_local_test_port=bool(network.get("local_only") and network.get("local_test_fallback")))
    if parsed_origin["https_port"] != selected_https_port:
        raise RuntimeError("Configured HTTPS origin port does not match the selected ingress port.")
    if parsed_origin["origin"].rstrip("/") != public_origin.rstrip("/"):
        raise RuntimeError("The configured public website origin is not normalized or does not match the selected hostname.")
    obsolete = {"AJ_PRIMARY_ADMIN_USER_ID", "AJ_PRIMARY_ADMIN_EMAIL", "AJ_AUTH_BOOTSTRAP_SECRET"}
    updates = {
        "AJ_PUBLIC_ORIGIN": public_origin,
        "AJ_PUBLIC_HOST": str(network.get("hostname") or urlsplit(str(network["origin"])).hostname or "localhost"),
        "AJ_ALLOWED_BROWSER_ORIGINS": ",".join([str(network.get("origin") or "").rstrip("/")] + ["https://" + str(a) for a in (network.get("host_aliases") or [])]),
        "AJ_BACKEND_PORT": str(network["backend_port"]),
        "AJ_HTTPS_PORT": str(network["https_port"]),
        "AJ_FRONTEND_PORT": str(network["frontend_port"]),
        "PORT": str(network["backend_port"]),
        "BACKEND_PORT": str(network["backend_port"]),
        "PROXY_PORT": str(network["https_port"]),
        "HTTPS_PORT": str(network["https_port"]),
        "VITE_PORT": str(network["frontend_port"]),
        "FRONTEND_PORT": str(network["frontend_port"]),
    }
    updates["AJ_PROXY_EXTERNAL"] = "1" if network.get("ingress_mode") == "shared-existing-aj-proxy" else "0"
    for key, value in (network.get("existing_env_values") or {}).items():
        if key not in updates and key not in obsolete:
            updates[key] = value

    seen, output = set(), []
    for line in lines:
        match = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=", line)
        key = match.group(1) if match else None
        if key in obsolete:
            continue
        if key in updates:
            if key not in seen:
                output.append(f"{key}={updates[key]}")
                seen.add(key)
        else:
            output.append(line)
    for key, value in updates.items():
        if key not in seen:
            output.append(f"{key}={value}")
    env_path.write_text("\n".join(output).rstrip() + "\n", encoding="utf-8")
    verified = _read_env_file(env_path)
    missing = [key for key in ("AJ_PUBLIC_ORIGIN", "AJ_BACKEND_PORT", "AJ_HTTPS_PORT") if not verified.get(key)]
    if missing:
        raise RuntimeError("Application .env is missing required deployment settings: " + ", ".join(missing))
    leftovers = sorted(key for key in obsolete if key in verified)
    if leftovers:
        raise RuntimeError("Obsolete SuperAdmin environment keys remain in .env: " + ", ".join(leftovers))
    # sample.env is an input template only; all required values now live in .env.
    # Remove it from the installed application to avoid three competing env files.
    if sample_path.exists():
        sample_path.unlink()
    legacy_deployment_env = source / ".env.deployment"
    if legacy_deployment_env.exists():
        legacy_deployment_env.unlink()
    return {"env_file": ".env", "created_from_sample": created_from_sample,
            "obsolete_superadmin_env_keys_removed": sorted(obsolete)}


def prepare_first_run_superadmin(source: Path, email: str, existing_install_path: str | None = None) -> dict:
    """Create a one-time setup token file consumed by the app after first admin registration."""
    import sqlite3
    import hashlib

    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", str(email or "")):
        raise RuntimeError("A valid SuperAdmin email is required before first-run setup.")
    auth_source = source / "server" / "uiauth" / "authRoutes.js"
    ui_source = source / "src" / "auth" / "AJLocalLogin.tsx"
    if not auth_source.is_file() or not ui_source.is_file():
        raise RuntimeError("The application source is missing the first-run SuperAdmin setup files.")
    auth_text = auth_source.read_text(encoding="utf-8-sig")
    ui_text = ui_source.read_text(encoding="utf-8-sig")
    # Permit configured apex/www aliases without turning off same-origin protection.
    origin_anchor = '    const configuredValue = String(process.env.AJ_PUBLIC_ORIGIN || "").trim();'
    origin_replacement = '    const configuredValue = [process.env.AJ_PUBLIC_ORIGIN || "", process.env.AJ_ALLOWED_BROWSER_ORIGINS || ""].filter(Boolean).join(",").trim();'
    if origin_anchor in auth_text:
        auth_text = auth_text.replace(origin_anchor, origin_replacement, 1)
    elif origin_replacement not in auth_text:
        raise RuntimeError("authRoutes.js browser-origin policy anchor changed; refusing an unsafe alias/CORS patch.")
    auth_contract = ("first-run-bootstrap.json", "setupToken", "tokenHash", "validFirstRunToken")
    ui_contract = ("setupToken", "/api/auth/register-first", "configuredEmail", "readOnly={mode === \"bootstrap\"}")
    missing_auth = [item for item in auth_contract if item not in auth_text]
    missing_ui = [item for item in ui_contract if item not in ui_text]
    if missing_auth or missing_ui:
        details = []
        if missing_auth: details.append("backend: " + ", ".join(missing_auth))
        if missing_ui: details.append("UI: " + ", ".join(missing_ui))
        raise RuntimeError("The application source does not include the required first-run SuperAdmin setup (" + "; ".join(details) + "). Update the application source before deployment.")
    # The cloned application owns its deployment-independent HTTPS origin policy.
    # The installer supplies AJ_PUBLIC_ORIGIN in .env and preserves authentication routes.
    # or adds hostname exceptions at installation time.
    if "AJ_PUBLIC_ORIGIN" not in auth_text or "isAllowedBrowserOrigin" not in auth_text:
        raise RuntimeError("The cloned authentication source does not include the deployment-configured HTTPS origin policy. Update the application source before deployment.")
    # Exchange the one-time setup URL for an HttpOnly cookie so setup can resume
    # after the original URL is closed, without exposing the token to page scripts.
    setup_state_old = '  const [setupToken, setSetupToken] = useState("");'
    setup_state_new = setup_state_old + '\n  const [setupAuthorized, setSetupAuthorized] = useState(false);\n  const [setupStatusLoaded, setSetupStatusLoaded] = useState(false);'
    if setup_state_new not in ui_text:
        if ui_text.count(setup_state_old) != 1:
            raise RuntimeError("AJLocalLogin.tsx does not expose first-run setup authorization state.")
        ui_text = ui_text.replace(setup_state_old, setup_state_new, 1)

    ui_initial_mode_old = '  const [mode, setMode] = useState<Mode>("login");'
    ui_initial_mode_new = '  const [mode, setMode] = useState<Mode>("bootstrap");'
    if ui_initial_mode_old in ui_text:
        ui_text = ui_text.replace(ui_initial_mode_old, ui_initial_mode_new, 1)
    elif ui_initial_mode_new not in ui_text:
        raise RuntimeError("AJLocalLogin.tsx does not start in the fail-closed setup state.")

    status_fetch_old = 'fetch("/api/auth/status", { cache: "no-store", credentials: "include" })'
    status_fetch_new = 'fetch(`/api/auth/status?setup=${encodeURIComponent(new URLSearchParams(window.location.search).get("aj_setup") || "")}`, { cache: "no-store", credentials: "include" })'
    if status_fetch_old in ui_text:
        if ui_text.count(status_fetch_old) != 1:
            raise RuntimeError("Expected exactly one auth status fetch in AJLocalLogin.tsx.")
        ui_text = ui_text.replace(status_fetch_old, status_fetch_new, 1)
    elif "api/auth/status?setup=" not in ui_text:
        raise RuntimeError("AJLocalLogin.tsx does not forward the one-time setup token to /api/auth/status.")

    ui_bootstrap_old = '''      .then(async (res) => {
        const data = await res.json();
        if (!res.ok || !data.success) return;
        if (!active) return;
        setRegistrationRequired(Boolean(data.registrationRequired));
        const token = new URLSearchParams(window.location.search).get("aj_setup") || "";
        if (token && data.firstRun && data.configuredEmail) {
          setSetupToken(token);
          setForm(prev => ({ ...prev, email: data.configuredEmail }));
          setMode("bootstrap");
        }
      })
      .catch(() => {});'''
    ui_bootstrap_new = '''      .then(async (res) => {
        const data = await res.json();
        if (!res.ok || !data.success) {
          if (active) {
            setMessage("Unable to verify installation setup. Refresh the page.");
            setSetupStatusLoaded(true);
          }
          return;
        }
        if (!active) return;
        setRegistrationRequired(Boolean(data.registrationRequired));
        if (data.registrationRequired) {
          setMode("bootstrap");
          if (data.firstRun && data.configuredEmail) {
            setSetupAuthorized(true);
            setSetupToken("");
            setForm(prev => ({ ...prev, email: data.configuredEmail }));
            const cleanUrl = new URL(window.location.href);
            cleanUrl.searchParams.delete("aj_setup");
            window.history.replaceState({}, document.title, `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
          } else {
            setSetupAuthorized(false);
            setMessage("Initial SuperAdmin setup is pending. Open the one-time setup link provided by the deployment installer to authorize this browser.");
          }
        } else {
          setMode("login");
        }
        setSetupStatusLoaded(true);
      })
      .catch(() => {
        if (active) {
          setMessage("Unable to verify installation setup. Refresh the page.");
          setSetupStatusLoaded(true);
        }
      });'''
    if ui_bootstrap_old in ui_text:
        ui_text = ui_text.replace(ui_bootstrap_old, ui_bootstrap_new, 1)
    elif ui_bootstrap_new not in ui_text:
        raise RuntimeError("AJLocalLogin.tsx does not keep first-run setup exclusive until an admin exists.")

    ui_setup_form_old = '        <form onSubmit={submit} className="aj-auth-form">'
    ui_setup_form_new = '''        {mode === "bootstrap" && !setupAuthorized ? (
          <div className="aj-auth-message">{setupStatusLoaded ? (message || "Initial SuperAdmin setup is pending.") : "Checking installation setup..."}</div>
        ) : (
        <form onSubmit={submit} className="aj-auth-form">'''
    if ui_setup_form_new in ui_text:
        pass
    elif ui_setup_form_old in ui_text:
        if ui_text.count(ui_setup_form_old) != 1:
            raise RuntimeError("Expected exactly one auth form in AJLocalLogin.tsx.")
        ui_text = ui_text.replace(ui_setup_form_old, ui_setup_form_new, 1)
    else:
        raise RuntimeError("AJLocalLogin.tsx does not hide setup fields from unauthorized visitors.")

    ui_setup_form_close_old = '''        </form>

        <div className="footer-links"'''
    ui_setup_form_close_new = '''        </form>
        )}

        <div className="footer-links"'''
    if ui_setup_form_close_old in ui_text:
        ui_text = ui_text.replace(ui_setup_form_close_old, ui_setup_form_close_new, 1)
    elif ui_setup_form_close_new not in ui_text:
        raise RuntimeError("AJLocalLogin.tsx setup authorization form wrapper is incomplete.")

    auth_status_old = '''// AJ_FIRST_RUN_TOKEN_V1
router.get("/status", (req, res) => {
  const count = db.prepare("SELECT COUNT(*) AS count FROM aj_users").get().count;
  const cfg = count === 0 ? readFirstRunBootstrap() : null;
  const authorized = Boolean(cfg && validFirstRunToken(String(req.query?.setup || "")));
  res.set("Cache-Control", "no-store");
  res.json({ success: true, registrationRequired: count === 0, bootstrapRequired: count === 0,
    firstRun: authorized, configuredEmail: authorized ? cfg.email : null });
});'''
    auth_status_new = '''// AJ_FIRST_RUN_RESUME_V1
const FIRST_RUN_COOKIE = "aj_first_run_setup";
router.get("/status", (req, res) => {
  const count = db.prepare("SELECT COUNT(*) AS count FROM aj_users").get().count;
  const cfg = count === 0 ? readFirstRunBootstrap() : null;
  const queryToken = String(req.query?.setup || "");
  const cookieToken = getCookie(req, FIRST_RUN_COOKIE);
  const authorizedToken = validFirstRunToken(queryToken) ? queryToken : cookieToken;
  const authorized = Boolean(cfg && validFirstRunToken(authorizedToken));
  if (authorized && queryToken) {
    res.setHeader("Set-Cookie", `${FIRST_RUN_COOKIE}=${encodeURIComponent(authorizedToken)}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Strict`);
  }
  if (count > 0) {
    res.setHeader("Set-Cookie", `${FIRST_RUN_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict`);
  }
  res.set("Cache-Control", "no-store");
  res.json({ success: true, registrationRequired: count === 0, bootstrapRequired: count === 0,
    firstRun: authorized, configuredEmail: authorized ? cfg.email : null });
});'''
    if auth_status_old in auth_text:
        auth_text = auth_text.replace(auth_status_old, auth_status_new, 1)
    elif "AJ_FIRST_RUN_RESUME_V1" not in auth_text:
        raise RuntimeError("authRoutes.js does not match the supported first-run status endpoint.")

    ui_source.write_text(ui_text, encoding="utf-8", newline="")
    auth_registration_old = '''  const bootstrap = readFirstRunBootstrap();
  if (!bootstrap || !validFirstRunToken(String(req.body?.setupToken || "")))
    return jsonError(res, 403, "A valid one-time deployment setup link is required.");'''
    auth_registration_new = '''  const bootstrap = readFirstRunBootstrap();
  const setupToken = String(req.body?.setupToken || getCookie(req, FIRST_RUN_COOKIE) || "");
  if (!bootstrap || !validFirstRunToken(setupToken))
    return jsonError(res, 403, "A valid one-time deployment setup link is required.");'''
    if auth_registration_old in auth_text:
        auth_text = auth_text.replace(auth_registration_old, auth_registration_new, 1)
    elif auth_registration_new not in auth_text:
        raise RuntimeError("authRoutes.js does not accept the secure first-run setup cookie.")

    auth_registration_success_old = '''    try { fs.unlinkSync(path.join(dataDir, "first-run-bootstrap.json")); } catch {}
    const publicUser = createSessionForUser(user, res);'''
    auth_registration_success_new = '''    try { fs.unlinkSync(path.join(dataDir, "first-run-bootstrap.json")); } catch {}
    try { fs.unlinkSync(path.resolve(dataDir, "../../.runtime-cert/first-run-launch-token.txt")); } catch {}
    try { fs.unlinkSync(path.resolve(dataDir, "../../../.logs/first-run-launch-token.txt")); } catch {}
    res.setHeader("Set-Cookie", `${FIRST_RUN_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict`);
    const publicUser = createSessionForUser(user, res);'''
    if auth_registration_success_old in auth_text:
        auth_text = auth_text.replace(auth_registration_success_old, auth_registration_success_new, 1)
    elif auth_registration_success_new not in auth_text:
        raise RuntimeError("authRoutes.js does not clear first-run authorization after successful setup.")
    auth_source.write_text(auth_text, encoding="utf-8", newline="")
    auth_dir = source / "server" / "uiauth" / "data"
    db_path = auth_dir / "aj-auth.sqlite"
    needs_setup = True
    if db_path.is_file():
        try:
            with sqlite3.connect(str(db_path)) as db:
                table = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='aj_users'").fetchone()
                if table:
                    needs_setup = db.execute("SELECT COUNT(*) FROM aj_users").fetchone()[0] == 0
        except sqlite3.Error as exc:
            raise RuntimeError(f"Cannot safely inspect the existing SQLite auth database: {exc}") from exc

    # Upgrades preserve the old SQLite data directory after promotion. Inspect that
    # database now, before generating a first-run token for an installation that
    # already has a SuperAdmin account.
    if existing_install_path:
        existing_db = Path(existing_install_path) / "server" / "uiauth" / "data" / "aj-auth.sqlite"
        if existing_db.is_file():
            try:
                with sqlite3.connect(str(existing_db)) as db:
                    table = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='aj_users'").fetchone()
                    if table:
                        needs_setup = db.execute("SELECT COUNT(*) FROM aj_users").fetchone()[0] == 0
            except sqlite3.Error as exc:
                raise RuntimeError(f"Cannot safely inspect the existing installation auth database: {exc}") from exc

    bootstrap_path = auth_dir / "first-run-bootstrap.json"
    if not needs_setup:
        if bootstrap_path.exists():
            bootstrap_path.unlink()
        return {"required": False, "configured_email": str(email).lower(), "token": None}

    token = secrets.token_urlsafe(32)
    normalized_email = str(email).strip().lower()
    tenant_domain = normalized_email.rsplit("@", 1)[1].lower()
    payload = {
        "email": normalized_email,
        "tenantName": tenant_domain,
        "tenantDomain": tenant_domain,
        "tokenHash": hashlib.sha256(token.encode("utf-8")).hexdigest(),
    }
    auth_dir.mkdir(parents=True, exist_ok=True)
    bootstrap_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    try:
        os.chmod(bootstrap_path, 0o600)
    except OSError:
        pass
    return {"required": True, "configured_email": payload["email"], "tenant_name": tenant_domain, "tenant_domain": tenant_domain, "token": token}


def validate_production_source_contract(source: Path) -> dict:
    """Reject stale source snapshots before dependencies, build, or promotion."""
    auth_path = source / "server" / "uiauth" / "authRoutes.js"
    login_path = source / "src" / "auth" / "AJLocalLogin.tsx"
    approvals_path = source / "src" / "components" / "RegistrationApprovalsPanel.tsx"
    messaging_path = source / "src" / "pages" / "Messagingwatchlist.tsx"
    required_files = (auth_path, login_path, approvals_path, messaging_path)
    missing_files = [str(p.relative_to(source)) for p in required_files if not p.is_file()]
    if missing_files:
        raise RuntimeError("The selected GitHub source is missing registration/approval files: " + ", ".join(missing_files))
    auth = auth_path.read_text(encoding="utf-8-sig")
    login = login_path.read_text(encoding="utf-8-sig")
    approvals = approvals_path.read_text(encoding="utf-8-sig")
    messaging = messaging_path.read_text(encoding="utf-8-sig")
    checks = {
        "persistent SQLite registration requests": "CREATE TABLE IF NOT EXISTS aj_registration_requests" in auth,
        "minimum-eight-character backend validation": "password.length >= 8" in auth,
        "public registration API": 'router.post("/register-request"' in auth,
        "registration request inbox API": 'router.get("/registration-requests"' in auth,
        "approval API": 'router.post("/registration-requests/:id/approve"' in auth,
        "rejection API": 'router.post("/registration-requests/:id/reject"' in auth,
        "minimum-eight-character frontend validation": "Password must be at least 8 characters." in login,
        "registration approval panel": "RegistrationApprovalsPanel" in approvals,
        "notification workspace integration": "RegistrationApprovalsPanel" in messaging,
        "SQLite first-run bootstrap": "first-run-bootstrap.json" in auth and "validFirstRunToken" in auth,
    }
    failed = [label for label, passed in checks.items() if not passed]
    if failed:
        raise RuntimeError("The selected GitHub branch does not contain the complete production registration/approval fix: " + "; ".join(failed) + ". Update the source branch before deployment.")
    return {"registration_approval_contract": "PASS", "checks": checks}


def _configure_linux_direct_proxy_route(source: Path, network: dict) -> dict | None:
    """Repair only this installation's hostname route for a Linux direct proxy.

    Older Windows-created proxy-routes.json files can contain drive-letter TLS
    paths. Node's path.resolve(ROOT, "C:\\...") treats those as relative on
    Linux, producing paths such as /usr/AjAlgoHomes/C:\\.... Store the TLS
    paths relative to the application root so the same route survives promotion
    from the temporary checkout into the final installation directory.
    """
    if not sys.platform.startswith("linux") or network.get("ingress_mode") != "https-443-direct":
        return None

    proxy_path = source / "proxy-server.js"
    if not proxy_path.is_file():
        return None
    proxy_text = proxy_path.read_text(encoding="utf-8-sig", errors="replace")
    dynamic_markers = ("AJ_MULTI_HOST_PROXY_V1", "const ROUTES_FILE", "function routeFor(", "Number(route.targetPort)")
    if not all(marker in proxy_text for marker in dynamic_markers):
        return None

    host = str(network["hostname"]).lower().rstrip(".")
    routes_path = source / "proxy-routes.json"
    if routes_path.is_file():
        try:
            config = json.loads(routes_path.read_text(encoding="utf-8-sig"))
        except Exception as exc:
            raise RuntimeError(f"The cloned proxy-routes.json is invalid; it was not modified: {exc}") from exc
    else:
        config = {"version": 1, "routes": {}}
    routes = config.get("routes")
    if not isinstance(routes, dict):
        raise RuntimeError("The cloned proxy-routes.json has no valid 'routes' object; it was not modified.")

    matching_keys = [key for key in routes if str(key).lower().rstrip(".") == host]
    if len(matching_keys) > 1:
        raise RuntimeError(f"The proxy route table contains multiple case variants for {host}; it was not modified.")
    route_key = matching_keys[0] if matching_keys else host
    existing = routes.get(route_key)
    if existing is not None and not isinstance(existing, dict):
        raise RuntimeError(f"The existing proxy route for {host} is not an object; it was not modified.")

    # The route table comes from the GitHub checkout, not from a live shared
    # paths, domains, upstream ports and certificate references. A fresh
    # direct-443 deployment owns only the hostname selected in this run.
    # Never transplant those repository routes into a new Linux installation.
    removed_inherited_routes = []
    for existing_host in list(routes):
        if str(existing_host).lower().rstrip(".") != host:
            del routes[existing_host]
            removed_inherited_routes.append(str(existing_host))

    # Replace only this requested host's backend and TLS locations; relative
    # cert paths remain valid after promotion to the final installation path.
    route = dict(routes.get(route_key) or existing or {})
    host_file_slug = re.sub(r"[^a-z0-9.-]", "-", host.lower()).strip(".") or "aj-host"
    route.update({
        "targetHost": "127.0.0.1",
        "targetPort": int(network["backend_port"]),
        "tlsKey": f"server/.runtime-cert/{host_file_slug}-tls-key.pem",
        "tlsCert": f"server/.runtime-cert/{host_file_slug}-tls-cert.pem",
        "upstreamHostHeader": f"localhost:{int(network['backend_port'])}",
        "websocketHostHeader": host,
        "websocketPaths": ["/ws/market"],
        "managedBy": "AJ-Institutional-Deployment-Kit",
        "deploymentPath": ".",
    })
    routes[route_key] = route
    alias_routes = []
    for alias in (network.get("host_aliases") or []):
        alias_key = str(alias).lower().rstrip(".")
        alias_existing = routes.get(alias_key)
        if alias_existing and alias_existing.get("managedBy") != "AJ-Institutional-Deployment-Kit":
            raise RuntimeError(f"Hostname alias {alias_key} already has an unmanaged proxy route; it was not overwritten.")
        alias_route = dict(route)
        alias_route["websocketHostHeader"] = alias_key
        routes[alias_key] = alias_route
        alias_routes.append(alias_key)
    config["version"] = 1
    config["routes"] = routes
    config["updatedAt"] = dt.datetime.now().astimezone().isoformat()

    staged = routes_path.with_suffix(".json.ajalgohomes-staged")
    staged.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    os.replace(staged, routes_path)
    if removed_inherited_routes:
        print("[HTTPS ROUTE] Removed inherited GitHub template routes not belonging to this deployment: " + ", ".join(removed_inherited_routes), flush=True)
    print(f"[HTTPS ROUTE] Linux routes configured for {host}" + (", " + ", ".join(alias_routes) if alias_routes else "") + f" -> 127.0.0.1:{int(network['backend_port'])}.", flush=True)
    return {"file": "proxy-routes.json", "changed": True, "hostname": host, "aliases": alias_routes,
            "tls_paths": f"server/.runtime-cert/{re.sub(r'[^a-z0-9.-]', '-', host.lower()).strip('.') or 'aj-host'}-tls-key.pem; server/.runtime-cert/{re.sub(r'[^a-z0-9.-]', '-', host.lower()).strip('.') or 'aj-host'}-tls-cert.pem",
            "removed_inherited_routes": removed_inherited_routes}



def _is_headless_linux_server() -> bool:
    """Identify a remote Linux session without a local graphical browser."""
    if not sys.platform.startswith("linux") or _is_wsl_environment():
        return False
    return not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def _verify_local_https_ingress(origin: str) -> tuple[bool, str]:
    """Probe the configured HTTPS ingress from the server after startup."""
    curl = shutil.which("curl")
    if not curl:
        return False, "curl is unavailable; runtime readiness was checked by the AJ launcher"
    target = str(origin or "").strip().rstrip("/") + "/"
    if not target.startswith("https://"):
        return False, "selected origin is not HTTPS"
    try:
        result = subprocess.run(
            [curl, "--silent", "--show-error", "--connect-timeout", "5", "--max-time", "20",
             "--output", os.devnull, "--write-out", "%{http_code}", target],
            capture_output=True, text=True, timeout=25
        )
        status = (result.stdout or "").strip()
        if result.returncode == 0 and status.isdigit() and 200 <= int(status) < 400:
            return True, f"HTTPS {status} from this server"
        detail = (result.stderr or "").strip() or f"curl exit {result.returncode}, HTTP {status or 'no response'}"
        return False, detail[-500:]
    except Exception as exc:
        return False, str(exc)


def _open_deployed_website(url: str) -> bool:
    """Open the selected deployment URL using the current desktop's default browser."""
    target = str(url or "").strip()
    if not target:
        return False
    if _is_headless_linux_server():
        print("[BROWSER] Headless Linux server detected; the browser will be opened from your workstation, not on this server.", flush=True)
        return False
    try:
        parsed = urlsplit(target)
        if parsed.scheme not in ("https", "http") or not parsed.netloc:
            return False
        if os.name == "nt":
            os.startfile(target)  # type: ignore[attr-defined]
            return True
        if os.environ.get("WSL_DISTRO_NAME") or "microsoft" in platform.release().lower():
            launcher = shutil.which("cmd.exe") or shutil.which("cmd")
            if launcher:
                subprocess.Popen(
                    [launcher, "/c", "start", "", target],
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL, close_fds=True
                )
                return True
        opener = shutil.which("xdg-open")
        if opener:
            subprocess.Popen(
                [opener, target], stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                close_fds=True
            )
            return True
    except Exception as exc:
        print(f"[BROWSER WARNING] Automatic browser launch failed: {exc}", flush=True)
    return False


def _first_run_browser_url(origin: str, installed_root: Path) -> tuple[str, bool]:
    """Return the tokenized setup URL when bootstrap is pending; otherwise login URL."""
    base = str(origin or "").split(",")[0].strip()
    if not base:
        return "", False
    token_file = installed_root / "server" / ".runtime-cert" / "first-run-launch-token.txt"
    recovery_file = installed_root / ".logs" / "first-run-launch-token.txt"
    bootstrap_file = installed_root / "server" / "uiauth" / "data" / "first-run-bootstrap.json"
    if not bootstrap_file.is_file():
        return base, False
    try:
        source_file = token_file if token_file.is_file() else recovery_file
        if not source_file.is_file():
            return base, False
        token = source_file.read_text(encoding="utf-8").strip()
        if not token:
            return base, False
        if source_file == recovery_file:
            token_file.parent.mkdir(parents=True, exist_ok=True)
            token_file.write_text(token + "\n", encoding="utf-8")
            try: os.chmod(token_file, 0o600)
            except OSError: pass
        parts = urlsplit(base)
        query = dict(parse_qsl(parts.query, keep_blank_values=True))
        query["aj_setup"] = token
        return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment)), True
    except Exception as exc:
        print(f"[BROWSER WARNING] Could not prepare first-run setup URL: {exc}", flush=True)
        return base, False

def configure_cloned_application(source: Path, network: dict) -> dict:
    """Configure cloned runtime templates with the selected hostname and ports.

    Each target is backed up and each expected source anchor is checked. A source
    layout mismatch aborts before build rather than silently shipping stale ports.
    """
    origin = str(network["origin"]).rstrip("/")
    # The GitHub source is a portable template. Never promote maintainer-host
    # shared-proxy metadata or process receipts into a customer installation.
    for machine_state in (
        source / ".shared-proxy.json",
        source / ".ajalgohomes-shared-proxy-install.json",
        source / ".logs" / "shared-proxy-processes.json",
        source / ".logs" / "backend-process.json",
    ):
        try:
            machine_state.unlink()
        except FileNotFoundError:
            pass
        except IsADirectoryError:
            raise RuntimeError(f"Expected machine-specific runtime metadata file, found directory: {machine_state}")
    parsed = urlsplit(origin)
    if parsed.scheme != "https" or not parsed.hostname:
        raise RuntimeError(f"Invalid selected production origin: {origin}")
    host = parsed.hostname
    backend = int(network["backend_port"])
    https_port = int(network["https_port"])
    frontend = int(network["frontend_port"])
    local_test = bool(network.get("local_only") and network.get("local_test_fallback") and https_port == 8443)
    if (https_port != 443 and not local_test) or parsed.port not in ((None, 443) if not local_test else (8443,)):
        raise RuntimeError("HTTPS ingress must be 443, except explicitly selected local-only test mode on 8443.")
    if not network.get("primary_admin_email"):
        raise RuntimeError("A SuperAdmin email is required.")
    env_report = prepare_application_env(source, network)
    first_run_report = prepare_first_run_superadmin(
        source, network["primary_admin_email"], network.get("existing_install_path")
    )
    network["first_run_setup_token"] = first_run_report["token"]
    # Deployment settings live in the application's single .env file.
    # Remove any legacy split deployment file from previous kit revisions.
    legacy_deployment_env = source / ".env.deployment"
    if legacy_deployment_env.exists():
        legacy_deployment_env.unlink()

    def patch(name, transforms):
        path = source / name
        if not path.is_file():
            raise RuntimeError(f"Required runtime template is missing: {name}")
        original = path.read_text(encoding="utf-8")
        updated = original
        for old, new, label in transforms:
            if isinstance(old, re.Pattern):
                updated, replacements = old.subn(new, updated, count=1)
                if replacements != 1:
                    raise RuntimeError(f"Cannot safely configure {name}: expected anchor missing ({label}).")
            else:
                if old not in updated:
                    raise RuntimeError(f"Cannot safely configure {name}: expected anchor missing ({label}).")
                updated = updated.replace(old, new, 1)
        # The source is a disposable Git export until promotion; do not leave
        # developer-only .bak files in the customer installation.
        stale_backup = path.with_name(path.name + ".ajalgohomes-deploy-template.bak")
        if stale_backup.exists():
            stale_backup.unlink()
        path.write_text(updated, encoding="utf-8", newline="")
        return {"file": name, "backup": None, "changed": updated != original}

    reports = []
    # Keep the promoted install tidy if the upstream repository contains stale
    # deployment-generated artifacts from an earlier attempt.
    for obsolete_artifact in (
        source / ".env.deployment",
        source / "start-production.js.ajalgohomes-deploy-template.bak",
    ):
        if obsolete_artifact.exists():
            obsolete_artifact.unlink()
    proxy_path = source / "proxy-server.js"
    proxy_text = proxy_path.read_text(encoding="utf-8-sig", errors="replace") if proxy_path.is_file() else ""
    dynamic_proxy_contract = (
        "AJ_MULTI_HOST_PROXY_V1",
        "const ROUTES_FILE",
        "function routeFor(",
        "Number(route.targetPort)",
        'server.on("upgrade"',
        "server.listen(LISTEN_PORT",
    )
    if all(marker in proxy_text for marker in dynamic_proxy_contract):
        if sys.platform.startswith("linux") and network.get("ingress_mode") == "https-443-direct":
            route_report = _configure_linux_direct_proxy_route(source, network)
            if route_report:
                reports.append(route_report)
        # This proxy already resolves each hostname through proxy-routes.json.
        # A shared ingress uses the existing external listener and must not be
        # rewritten. A direct install only needs its listener port made configurable.
        if network.get("ingress_mode") == "shared-existing-aj-proxy":
            reports.append({
                "file": "proxy-server.js",
                "backup": None,
                "changed": False,
                "mode": "existing multi-host route table; preserved without rewriting",
            })
        else:
            listen_anchor = "const LISTEN_PORT = 443;"
            if listen_anchor in proxy_text:
                reports.append(patch("proxy-server.js", [
                    (listen_anchor, 'const LISTEN_PORT = Number(process.env.HTTPS_PORT || process.env.PROXY_PORT || 443);', 'dynamic proxy listener port')
                ]))
            elif "const LISTEN_PORT = Number(process.env.HTTPS_PORT || process.env.PROXY_PORT || 443);" in proxy_text:
                reports.append({"file": "proxy-server.js", "backup": None, "changed": False, "mode": "listener port already configurable"})
            else:
                raise RuntimeError("The multi-host proxy uses an unsupported listener-port declaration; it was not modified.")
    else:
        reports.append(patch("proxy-server.js", [
            ('const TARGET_PORT = 3001;', 'const TARGET_PORT = Number(process.env.BACKEND_PORT || process.env.PORT || 3001);', 'backend upstream port'),
            ('const upstreamPort = isMarketWebSocket ? 3001 : TARGET_PORT;', 'const upstreamPort = TARGET_PORT;', 'market websocket upstream'),
            ('host: "localhost:3001"', 'host: "localhost:" + TARGET_PORT', 'proxy host header'),
            (re.compile(r'headers: \{ \.\.\.req\.headers, host: ["\'][^"\']+["\'] \}'), 'headers: { ...req.headers, host: process.env.AJ_PUBLIC_HOST || req.headers.host || "localhost" }', 'websocket host header'),
            ('    443,\n    bindHost,\n    () => {\n        console.log("[PROXY] Listening on HTTPS port 443");',
             '    Number(process.env.HTTPS_PORT || process.env.PROXY_PORT || 443),\n    bindHost,\n    () => {\n        console.log("[PROXY] Listening on HTTPS port " + (process.env.HTTPS_PORT || process.env.PROXY_PORT || 443));',
             'HTTPS listener'),
        ]))
    if (source / "start-production.js").is_file():
        # Backward compatibility for older repositories using the split
        # launcher. The consolidated lifecycle below is used when absent.
        reports.append(patch("start-production.js", [
            (re.compile(r'(?m)^([ \t]*)PORT: "3001",$'),
             r'\1PORT: String(process.env.BACKEND_PORT || process.env.PORT || 3001),\n\1BACKEND_PORT: String(process.env.BACKEND_PORT || process.env.PORT || 3001),\n\1HTTPS_PORT: String(process.env.HTTPS_PORT || process.env.PROXY_PORT || 443),\n\1PROXY_PORT: String(process.env.HTTPS_PORT || process.env.PROXY_PORT || 443),',
             'production environment ports'),
            (re.compile(r'(?m)^([ \t]*)AJ_INSTITUTIONAL_BACKEND_PORT: "3001",$'),
             r'\1AJ_INSTITUTIONAL_BACKEND_PORT: String(process.env.BACKEND_PORT || process.env.PORT || 3001),',
             'AJ backend port environment'),
            (re.compile(r'start\(\s*(["\']PROXY["\'])\s*,\s*\[\s*path\.join\(\s*ROOT\s*,\s*(["\']proxy-server\.js["\'])\s*\)\s*\]\s*,'),
             r'start(\1, [\2],',
             'normalize path.join proxy launcher argument'),
            (re.compile(
                r'(?ms)^(?P<indent>[ \t]*)const useExternalProxy = process\.env\.AJ_PROXY_EXTERNAL === "1";\n'
                r'(?P=indent)if \(!useExternalProxy\) \{.*?^(?P=indent)\}(?=\r?$)'
            ),
             r'''\g<indent>const browserOrigin = (process.env.AJ_PUBLIC_ORIGIN || "https://127.0.0.1/").replace(/\\/+$/, "") + "/";
    \g<indent>if (process.env.AJ_PROXY_EXTERNAL === "1") {
    \g<indent>    console.log("[PRODUCTION] Using existing shared HTTPS proxy; not starting a second listener.");
    \g<indent>} else {
    \g<indent>    console.log("[PRODUCTION] Starting HTTPS reverse proxy on port 443.");
    \g<indent>    start("PROXY", ["proxy-server.js"], {
    \g<indent>        ...env,
    \g<indent>        PROXY_HOST: process.env.PROXY_HOST || "0.0.0.0"
    \g<indent>    });
    \g<indent>}
    \g<indent>
    \g<indent>await waitFor(
    \g<indent>    "Production frontend through HTTPS ingress",
    \g<indent>    browserOrigin,
    \g<indent>    30000,
    \g<indent>    result => result.ok && result.contentType.toLowerCase().includes("text/html")
    \g<indent>);''',
             'shared proxy startup selection'),
            (re.compile(r'(?m)^([ \t]*windowsHide:\s*)(?:false|true)(\s*)$'), r'\1true\2', 'spawn windowsHide'),
            ('"https://127.0.0.1:3001/health"', '`https://127.0.0.1:${env.BACKEND_PORT}/health`', 'backend health URL'),
            ('"https://127.0.0.1/"', '`https://127.0.0.1:${env.HTTPS_PORT}/`', 'proxy health URL'),
            (re.compile(
                r'(?m)^(?P<indent>[ \t]*)console\.log\("Frontend : https://localhost/"\);\n'
                r'(?P=indent)console\.log\("Backend  : https://127\.0\.0\.1:3001"\);\n'
                r'(?P=indent)console\.log\("Health   : https://127\.0\.0\.1:3001/health"\);'
            ),
             r'\g<indent>console.log("Frontend : " + (process.env.AJ_PUBLIC_ORIGIN || "https://localhost/"));\n'
             r'\g<indent>console.log("Backend  : https://127.0.0.1:" + env.BACKEND_PORT);\n'
             r'\g<indent>console.log("Health   : https://127.0.0.1:" + env.BACKEND_PORT + "/health");',
             'production banner URLs'),
        ]))
    else:
        launcher = source / "ajalgohomes.js"
        if not launcher.is_file():
            raise RuntimeError("Production startup entry point is missing: expected ajalgohomes.js (consolidated) or start-production.js (legacy).")
        launcher_text = launcher.read_text(encoding="utf-8-sig", errors="replace")
        consolidated_markers = ("--internal-backend-supervisor", "runBackendSupervisor", "async function startMode(")
        if not all(marker in launcher_text for marker in consolidated_markers):
            raise RuntimeError("ajalgohomes.js is present but does not match the supported consolidated production supervisor contract; refusing to deploy an unverified startup layout.")
        reports.append({"file": "ajalgohomes.js", "backup": None, "changed": False,
                        "mode": "consolidated production lifecycle/supervisor; preserved for Linux-specific launcher configuration"})
    (source / "AJ-DEPLOYMENT-SOURCE-CONFIGURATION.json").write_text(
        json.dumps({"origin": origin, "hostname": host, "backend_port": backend,
                    "https_port": https_port, "frontend_port": frontend, "ingress_mode": network.get("ingress_mode", "shared-443-required"),
                    "patched_files": reports}, indent=2) + "\n", encoding="utf-8"
    )
    return {"origin": origin, "hostname": host, "backend_port": backend,
            "https_port": https_port, "frontend_port": frontend, "ingress_mode": network.get("ingress_mode", "shared-443-required"), "patched_files": reports,
            "environment": env_report, "first_run": {k: v for k, v in first_run_report.items() if k != "token"},
            "primary_admin_email": network["primary_admin_email"]}



def configure_shared_proxy(network: dict, installed_root: Path) -> dict | None:
    """Install a backed-up multi-host proxy and add one hostname route to the existing AJ proxy."""
    if network.get("ingress_mode") != "shared-existing-aj-proxy":
        return None
    proxy_root = Path(str(network.get("shared_proxy_root") or "")).resolve()
    _validate_existing_aj_proxy_root(proxy_root)
    host = str(network["hostname"]).lower().rstrip(".")
    if host in {"ajtrade.in", "localhost", "127.0.0.1"}:
        raise RuntimeError(f"Hostname {host} is reserved by the existing AJ Trade proxy and cannot be reused.")

    host_slug = re.sub(r"[^a-z0-9.-]", "-", host).strip(".") or "aj-host"
    tls_key = (installed_root / "server" / ".runtime-cert" / "tls" / f"{host_slug}-tls-key.pem").resolve()
    tls_cert = (installed_root / "server" / ".runtime-cert" / "tls" / f"{host_slug}-tls-cert.pem").resolve()
    if not tls_key.is_file() or not tls_cert.is_file():
        raise RuntimeError("The new application's hostname TLS certificate/key pair is missing after promotion.")

    proxy_file = proxy_root / "proxy-server.js"
    routes_file = proxy_root / "proxy-routes.json"
    stamp_id = stamp()
    # Keep rollback snapshots, but never leave backup sidecars beside live proxy
    # files. This is a hidden, timestamped recovery archive, not disposable data.
    proxy_backup_dir = proxy_root / ".ajalgohomes-backups" / "shared-proxy" / stamp_id
    proxy_backup_dir.mkdir(parents=True, exist_ok=False)
    proxy_backup = proxy_backup_dir / "proxy-server.js"
    routes_backup = proxy_backup_dir / "proxy-routes.json" if routes_file.exists() else None

    # Validate and prepare all route changes before touching either live file.
    if routes_file.exists():
        try:
            cfg = json.loads(routes_file.read_text(encoding="utf-8-sig"))
        except Exception as exc:
            raise RuntimeError(f"Existing shared proxy route file is invalid JSON and was not changed: {exc}") from exc
    else:
        cfg = {"version": 1, "routes": {}}
    routes = cfg.get("routes")
    if not isinstance(routes, dict):
        raise RuntimeError("Existing proxy-routes.json has no valid 'routes' object; it was not modified.")

    legacy = {
        "targetHost": "127.0.0.1",
        "targetPort": 3001,
        "tlsKey": str((proxy_root / "server" / ".runtime-cert" / "ajtrade.in-key.pem").resolve()),
        "tlsCert": str((proxy_root / "server" / ".runtime-cert" / "ajtrade.in.pem").resolve()),
        "upstreamHostHeader": "localhost:3001",
        "websocketHostHeader": "ajtrade.in",
        "websocketPaths": ["/ws/market"],
        "managedBy": "AJ-legacy-default"
    }
    routes.setdefault("ajtrade.in", dict(legacy))
    routes.setdefault("localhost", dict(legacy))
    routes.setdefault("127.0.0.1", dict(legacy))
    # Migrate only AJ-managed legacy aliases. Preserve unrelated/operator-owned
    # routes, but never keep fixed ajtrade-key.pem / ajtrade.pem references.
    for legacy_host in ("ajtrade.in", "localhost", "127.0.0.1"):
        legacy_route = routes.get(legacy_host)
        if not isinstance(legacy_route, dict):
            continue
        legacy_managed = legacy_route.get("managedBy") in (None, "", "AJ-legacy-default", "AJ-local-runtime")
        old_key = str(legacy_route.get("tlsKey") or "").replace(chr(92), "/")
        old_cert = str(legacy_route.get("tlsCert") or "").replace(chr(92), "/")
        if legacy_managed and old_key.endswith("/ajtrade-key.pem") and old_cert.endswith("/ajtrade.pem"):
            legacy_route["tlsKey"] = "server/.runtime-cert/ajtrade.in-key.pem"
            legacy_route["tlsCert"] = "server/.runtime-cert/ajtrade.in.pem"

    existing = routes.get(host)
    if existing and existing.get("managedBy") != "AJ-Institutional-Deployment-Kit":
        raise RuntimeError(f"Hostname {host} already has an unmanaged route in the shared proxy. It was not overwritten.")

    primary_route = {
        "targetHost": "127.0.0.1",
        "targetPort": int(network["backend_port"]),
        "tlsKey": str(tls_key),
        "tlsCert": str(tls_cert),
        "upstreamHostHeader": f"localhost:{int(network['backend_port'])}",
        "websocketHostHeader": host,
        "websocketPaths": ["/ws/market"],
        "managedBy": "AJ-Institutional-Deployment-Kit",
        "deploymentPath": str(installed_root.resolve())
    }
    routes[host] = primary_route
    for alias in (network.get("host_aliases") or []):
        alias_key = str(alias).lower().rstrip(".")
        alias_existing = routes.get(alias_key)
        if alias_existing and alias_existing.get("managedBy") != "AJ-Institutional-Deployment-Kit":
            raise RuntimeError(f"Hostname alias {alias_key} already has an unmanaged shared-proxy route; it was not overwritten.")
        alias_route = dict(primary_route)
        alias_route["websocketHostHeader"] = alias_key
        routes[alias_key] = alias_route
    cfg["version"] = 1
    cfg["routes"] = routes
    cfg["updatedAt"] = dt.datetime.now().astimezone().isoformat()

    manifest = {
        "version": 1,
        "hostname": host,
        "proxyRoot": str(proxy_root),
        "proxyFile": str(proxy_file),
        "proxyBackup": str(proxy_backup),
        "routesFile": str(routes_file),
        "routesBackup": str(routes_backup) if routes_backup else None,
        "routesExistedBefore": bool(routes_backup),
        "proxyReplaced": b"AJ_MULTI_HOST_PROXY_V1" not in proxy_file.read_bytes(),
        "deploymentPath": str(installed_root.resolve()),
        "backendPort": int(network["backend_port"]),
        "installedAt": dt.datetime.now().astimezone().isoformat()
    }
    manifest_path = proxy_root / ".ajalgohomes-shared-proxy-install.json"
    original_proxy = proxy_file.read_bytes()
    original_routes = routes_file.read_bytes() if routes_file.exists() else None

    try:
        shutil.copy2(proxy_file, proxy_backup)
        if routes_file.exists() and routes_backup:
            shutil.copy2(routes_file, routes_backup)

        if b"AJ_MULTI_HOST_PROXY_V1" not in original_proxy:
            kit_proxy = kit_file("AJ-Shared-Proxy-Server.js")
            if not kit_proxy.is_file():
                raise RuntimeError(f"Shared proxy implementation is missing from the kit: {kit_proxy}")
            staged_proxy = proxy_file.with_suffix(".js.ajalgohomes-staged")
            shutil.copy2(kit_proxy, staged_proxy)
            os.replace(staged_proxy, proxy_file)

        staged_routes = routes_file.with_suffix(".json.ajalgohomes-staged")
        staged_routes.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
        os.replace(staged_routes, routes_file)
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    except Exception:
        # Restore both files if any part of the update fails.
        try:
            proxy_file.write_bytes(original_proxy)
            if original_routes is None:
                try:
                    routes_file.unlink()
                except FileNotFoundError:
                    pass
            else:
                routes_file.write_bytes(original_routes)
        except Exception as rollback_error:
            print(f"[ROLLBACK WARNING] Shared proxy file restoration failed: {rollback_error}", flush=True)
        raise

    print("\n[PASS] Shared HTTPS proxy updated with hostname route:", host, flush=True)
    print("[PASS] Existing ajtrade.in route preserved; rollback snapshot archived outside the live proxy directory:", proxy_backup, flush=True)
    print("[PASS] New certificate paths:", tls_cert, flush=True)
    return manifest


def archive_loose_shared_proxy_backups(proxy_root: Path | None) -> list[str]:
    """Move only known AJ-generated proxy backup sidecars into hidden recovery storage."""
    if not proxy_root or not proxy_root.is_dir():
        return []
    patterns = ("proxy-server.js.ajalgohomes-backup-*", "proxy-routes.json.ajalgohomes-backup-*")
    found = []
    for pattern in patterns:
        found.extend(p for p in proxy_root.glob(pattern) if p.is_file() and not p.is_symlink())
    if not found:
        return []
    target = proxy_root / ".ajalgohomes-backups" / "shared-proxy" / ("legacy-" + stamp())
    target.mkdir(parents=True, exist_ok=False)
    moved = []
    for item in found:
        destination = target / item.name
        shutil.move(str(item), str(destination))
        moved.append(str(destination))
    return moved


def rollback_shared_proxy(manifest: dict | None) -> None:
    if not manifest:
        return
    proxy_file = Path(manifest["proxyFile"])
    proxy_backup = Path(manifest["proxyBackup"])
    routes_file = Path(manifest["routesFile"])
    routes_backup = Path(manifest["routesBackup"]) if manifest.get("routesBackup") else None
    try:
        if proxy_backup.is_file():
            shutil.copy2(proxy_backup, proxy_file)
        if manifest.get("routesExistedBefore") and routes_backup and routes_backup.is_file():
            shutil.copy2(routes_backup, routes_file)
        else:
            try:
                routes_file.unlink()
            except FileNotFoundError:
                pass
        print("[ROLLBACK] Shared proxy files restored from timestamped backups. Restart the existing AJ runtime to reload the restored proxy source.", flush=True)
    except Exception as exc:
        print(f"[ROLLBACK WARNING] Could not fully restore shared proxy files: {exc}. Backups remain under {manifest.get('proxyRoot')}", flush=True)


def _probe_https(url: str, sni_host: str):
    """Connect to loopback:443 while using the requested SNI and Host values."""
    import http.client
    import ssl
    import socket
    parsed = urlsplit(url)
    path = parsed.path or "/"
    context = ssl._create_unverified_context()
    raw = socket.create_connection(("127.0.0.1", int(parsed.port or 443)), timeout=5)
    tls_sock = context.wrap_socket(raw, server_hostname=sni_host)
    conn = http.client.HTTPConnection("127.0.0.1", int(parsed.port or 443), timeout=5)
    conn.sock = tls_sock
    try:
        conn.request("GET", path, headers={"Host": sni_host, "Connection": "close"})
        response = conn.getresponse()
        body = response.read(4096)
        return response.status, {k.lower(): v for k, v in response.getheaders()}, body
    finally:
        conn.close()


def activate_shared_proxy(network: dict, manifest: dict) -> None:
    """Verify that the existing Linux multi-host proxy has loaded the new route."""
    root = Path(manifest["proxyRoot"])
    host = str(network["hostname"])
    proxy_source = root / "proxy-server.js"
    proxy_text = proxy_source.read_text(encoding="utf-8-sig", errors="replace")
    dynamic_route_contract = (
        "AJ_MULTI_HOST_PROXY_V1",
        "function readRoutes()",
        "function routeFor(",
        "const ROUTES_FILE",
        "Number(route.targetPort)",
    )
    if not all(marker in proxy_text for marker in dynamic_route_contract):
        raise RuntimeError(
            "The selected shared proxy is not the supported hot-reloadable multi-host proxy. "
            "Linux deployment will not execute a platform-specific restart command or interrupt the existing proxy. "
            "The staged route configuration and backups have been retained."
        )

    print("\\n[SHARED HTTPS] Dynamic AJ multi-host proxy detected.", flush=True)
    print("[SHARED HTTPS] Route configuration is read from proxy-routes.json; no proxy restart is required.", flush=True)
    print("[SHARED HTTPS] Existing route : ajtrade.in -> preserved", flush=True)
    print(f"[SHARED HTTPS] New route      : {host} -> 127.0.0.1:{network['backend_port']}", flush=True)
    deadline = __import__("time").monotonic() + 45
    last_error = None
    while __import__("time").monotonic() < deadline:
        try:
            old_status, old_headers, _ = _probe_https("https://127.0.0.1/", "ajtrade.in")
            new_status, new_headers, _ = _probe_https("https://127.0.0.1/", host)
            old_route = old_headers.get("x-aj-proxy-host", "").lower()
            new_route = new_headers.get("x-aj-proxy-host", "").lower()
            if old_route == "ajtrade.in" and new_route == host:
                print("[PASS] Existing ajtrade.in hostname is still recognized by the shared proxy on HTTPS 443.", flush=True)
                if old_status == 502:
                    print("[WARNING] ajtrade.in upstream backend is unavailable (HTTP 502); its route remains preserved.", flush=True)
                else:
                    print(f"[INFO] ajtrade.in upstream responded with HTTP {old_status}.", flush=True)
                print(f"[PASS] New hostname {host} is recognized by the shared proxy on HTTPS 443.", flush=True)
                if new_status == 502:
                    print(f"[INFO] {host} upstream is not started yet; production startup will perform the backend health check.", flush=True)
                else:
                    print(f"[INFO] {host} pre-start upstream response: HTTP {new_status}.", flush=True)
                print("[PASS] Existing production proxy and backend were not restarted.", flush=True)
                return
            last_error = f"ajtrade.in status={old_status}, route={old_route}; {host} status={new_status}, route={new_route}"
        except Exception as exc:
            last_error = str(exc)
        __import__("time").sleep(2)
    raise RuntimeError(
        "The live shared proxy did not recognize both hostname routes within 45 seconds. "
        "No existing production process was stopped. The route configuration and backups remain available. "
        f"Last verification: {last_error}. Manifest: {root / '.ajalgohomes-shared-proxy-install.json'}"
    )

def remember_install_path(dest: Path, shared_proxy_root: str | None = None) -> None:
    """Keep install metadata inside the selected installation directory."""
    receipt = {"install_path": str(dest.resolve()), "shared_proxy_root": str(Path(shared_proxy_root).resolve()) if shared_proxy_root else None}
    (dest / ".ajalgohomes-install-state.json").write_text(json.dumps(receipt, indent=2), encoding="utf-8")

def install_linux_management_command(install_root: Path) -> bool:
    """Install a system-wide `ajalgohomes` command for all Linux users."""
    if not sys.platform.startswith("linux"):
        return False
    launcher = Path(install_root).resolve() / "ajalgohomes.js"
    if not launcher.is_file():
        print(f"[WARNING] Management command not installed; launcher not found: {launcher}", flush=True)
        return False
    node_candidates = [Path("/usr/bin/node")]
    detected_node = shutil.which("node")
    if detected_node:
        node_candidates.append(Path(detected_node))
    node_path = None
    for candidate in node_candidates:
        if not candidate.is_file():
            continue
        version = subprocess.run([str(candidate), "--version"], text=True, capture_output=True, timeout=10)
        match = re.search(r"v(\d+)\.", (version.stdout or "").strip())
        if version.returncode == 0 and match and int(match.group(1)) >= 24:
            node_path = candidate.resolve()
            break
    if node_path is None:
        raise RuntimeError("Could not locate the verified Node.js 24+ runtime for the AJ AlgoHomes command wrapper.")
    script = (
        "#!/bin/sh\n"
        f"exec {shlex.quote(str(node_path))} "
        f"{shlex.quote(str(launcher))} \"$@\"\n"
    )
    fd, temp_name = tempfile.mkstemp(prefix="ajalgohomes-cli-", suffix=".sh")
    temp_path = Path(temp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as stream:
            stream.write(script)
        os.chmod(temp_path, 0o755)
        run(
            ["sudo", "install", "-o", "root", "-g", "root", "-m", "0755",
             str(temp_path), "/usr/local/bin/ajalgohomes"],
            capture=False, check=True, show_command=False
        )
        print("[PASS] System-wide AJ AlgoHomes command installed: /usr/local/bin/ajalgohomes", flush=True)
        print("[INFO] Use: sudo ajalgohomes -status | -status proxy | -status backend | -start production | -stop", flush=True)
        return True
    finally:
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            pass


def local_deploy():
    if platform.system().lower() not in ("windows", "linux"):
        raise RuntimeError("Only Windows and Linux are supported.")
    default = DEFAULT_WINDOWS if os.name == "nt" else DEFAULT_LINUX
    chosen_path = ask_path(default)
    _migrate_legacy_aj_names(chosen_path)
    dest, had_existing_install, destination_action = destination_policy(chosen_path)
    backup_dir = None
    promotion_started = False
    # Authenticate and prepare permissions before touching any existing files.
    if sys.platform.startswith("linux"):
        run(["sudo", "-v"], show_command=False)
        _start_sudo_keepalive()
    check_install_permissions(dest)
    # installation path, then ZIP/clear the previous tree before port selection.
    # Linux: stop the old AJ runtime first, then archive/remove the old tree
    # BEFORE checking ingress ports. This prevents an old proxy or stale state
    # from remaining active while the new deployment selects TCP 443.
    if sys.platform.startswith("linux"):
        # Also scan an apparently empty directory: a detached AJ process can
        # outlive the files that originally launched it.
        _stop_previous_aj_runtime(dest)
        # A dedicated AJ proxy can outlive a manually deleted install tree.
        # Recover that exact orphan before HTTPS port allocation; never infer
        # ownership from the port number alone.
        _stop_orphaned_aj_https_proxy(dest)
        if had_existing_install and destination_action == "backup":
            backup_dir = dest / ".ajalgohomes-backups" / stamp()
            backup_dir.mkdir(parents=True, exist_ok=False)
            moved = []
            for item in list(dest.iterdir()):
                if item == dest / ".ajalgohomes-backups":
                    continue
                shutil.move(str(item), str(backup_dir / item.name))
                moved.append(item.name)
            promotion_started = True
            print(f"[BACKUP] Archived {len(moved)} existing item(s) BEFORE port allocation: {backup_dir}", flush=True)
            print("[BACKUP] Includes the old .venv, proxy files/routes, runtime state/PID files, logs and interrupted workspaces when present.", flush=True)
        elif had_existing_install and destination_action in ("overwrite", "delete"):
            for item in list(dest.iterdir()):
                if destination_action == "overwrite" and item == dest / ".ajalgohomes-backups":
                    continue
                if item.is_dir() and not item.is_symlink():
                    shutil.rmtree(item)
                else:
                    item.unlink(missing_ok=True)
            print(f"[{destination_action.upper()}] Existing directory contents cleared BEFORE port allocation, as confirmed.", flush=True)
    # Extract helper assets only after the destination is selected and prepared.
    _prepare_support_bundle(dest)
    local_network = ask_local_network_config()
    if local_network.get("shared_proxy_root"):
        _migrate_legacy_aj_names(Path(local_network["shared_proxy_root"]))
    remember_install_path(dest, local_network.get("shared_proxy_root"))
    if os.name == "nt":
        existing_env_for_migration = None
    elif destination_action == "backup" and backup_dir:
        existing_env_for_migration = backup_dir / ".env"
    else:
        existing_env_for_migration = None
    ask_primary_admin_email(local_network, existing_env_for_migration)
    # Audit mode never enters this deployment path and never requests elevation.
    configure_hosts_entry(local_network)
    local_network["existing_install_path"] = str(dest) if had_existing_install else None
    if sys.platform.startswith("linux"):
        local_network["destination_action"] = destination_action
    preflight_stage = None
    if sys.platform.startswith("linux"):
        preflight_stage = dest / ".ajalgohomes-prerequisite-stage"
        preflight_stage.mkdir(parents=True, exist_ok=True)
        os.environ["AJ_DEPLOY_TOOLS_DIR"] = str(preflight_stage / "tools")
        Path(os.environ["AJ_DEPLOY_TOOLS_DIR"]).mkdir(parents=True, exist_ok=True)
    print("\nSYSTEM REQUIREMENTS", flush=True)
    # Verify/install host tools before asking for the repository or cloning source.
    # The launcher bootstraps Python only when absent so this orchestrator can run.
    while True:
        try:
            check_prerequisites(source=None)
            if preflight_stage is not None:
                shutil.rmtree(preflight_stage, ignore_errors=True)
                os.environ.pop("AJ_DEPLOY_TOOLS_DIR", None)
            break
        except Exception as preflight_error:
            print(f"\nAUTOMATIC SYSTEM SETUP NEEDS A RETRY: {preflight_error}", flush=True)
            print_manual_install_url(preflight_error)
            choice = input("Press R to retry automatic setup, or Q to stop: ").strip().lower()
            if choice != "r":
                raise RuntimeError("Prerequisite verification incomplete; deployment has not started.")
    uv_python = ensure_uv_environment(dest)
    repo = selected_repository()
    print(f"\nInstalling to: {dest}\nDownloading application source...", flush=True)

    # The selected destination is the sole local staging root. No checkout, archive,
    # installer, build log, or export is written to the user's profile or system TEMP.
    if os.name == "nt":
        dest.mkdir(parents=True, exist_ok=True)
    else:
        run(["sudo", "install", "-d", str(dest)])
        run(["sudo", "chown", "-R", f"{os.getuid()}:{os.getgid()}", str(dest)])
    bootstrap_work = dest / (".ajalgohomes-deploy-preflight-" + stamp())
    bootstrap_tools = bootstrap_work / "tools"
    work_root = None
    source = None
    runtime_url = None
    shared_proxy_manifest = None
    try:
        if os.name == "nt":
            bootstrap_tools.mkdir(parents=True, exist_ok=True)
            os.environ["AJ_DEPLOY_TOOLS_DIR"] = str(bootstrap_tools)
            while True:
                try:
                    _ensure_windows_git()
                    break
                except Exception as git_error:
                    print("\nA required source download component is unavailable. Installing or repairing it...")
                    print_manual_install_url(git_error)
                    if input("Install the required component in another window, return here, then press R to recheck (Q to quit): ").strip().lower() != "r":
                        raise
            shutil.rmtree(bootstrap_work, ignore_errors=True)
        else:
            if not shutil.which("git"):
                raise RuntimeError("Git failed final verification after automatic prerequisite installation.")

        # Destination itself is writable after the targeted permission check.
        if os.name != "nt" and os.geteuid() != 0:
            run(["sudo", "chown", "-R", f"{os.getuid()}:{os.getgid()}", str(dest)])
        work_root = dest / (".ajalgohomes-deploy-work-" + stamp())
        work_root.mkdir(parents=True, exist_ok=False)
        os.environ["AJ_DEPLOY_TOOLS_DIR"] = str(work_root / "tools")
        Path(os.environ["AJ_DEPLOY_TOOLS_DIR"]).mkdir(parents=True, exist_ok=True)
        os.environ["npm_config_cache"] = str(Path(os.environ["AJ_DEPLOY_TOOLS_DIR"]) / "npm-cache")
        network_config_path = work_root / "deployment-network.json"
        if local_network:
            # Do not serialize preserved .env secrets into deployment diagnostics/workspace JSON.
            safe_network = {k: v for k, v in local_network.items() if k not in {"existing_env_values", "existing_install_path"}}
            network_config_path.write_text(json.dumps(safe_network, indent=2) + "\n", encoding="utf-8")

        source, checkout = clone_source(repo, work_root)
        run_embedded_launcher_validation(source, dest)
        source_contract_report = validate_production_source_contract(source)
        source_commit_result = run(["git", "rev-parse", "HEAD"], cwd=checkout, capture=True, show_command=False, show_output=False)
        source_commit = (source_commit_result.stdout or "").strip()
        if not re.fullmatch(r"[0-9a-f]{40}", source_commit):
            raise RuntimeError("Could not verify the checked-out application source revision.")
        if not local_network:
            raise RuntimeError("Local website and port configuration is missing; refusing to deploy with template defaults.")
        source_config_report = configure_cloned_application(source, local_network)
        tls_name_report = configure_domain_specific_local_tls_names(source, local_network)
        print(f"Application URL: {source_config_report['origin']}", flush=True)
        while True:
            try:
                nodever = check_prerequisites(source=source)
                break
            except Exception as preflight_error:
                print(f"\nAUTOMATIC SYSTEM SETUP NEEDS A RETRY: {preflight_error}", flush=True)
                print_manual_install_url(preflight_error)
                choice = input("Press R to retry automatic setup, or Q to stop and retain the checkout: ").strip().lower()
                if choice == "r":
                    continue
                raise RuntimeError("Preflight is incomplete. Checkout retained inside the selected installation directory; no application build was started.")

        if os.name == "nt":
            ps = shutil.which("pwsh.exe") or shutil.which("pwsh")
            deployment_controller = kit_file("Invoke-AJ-Deployment.ps1")
            dependency_log = work_root / "windows-dependencies.log"
            if not deployment_controller.is_file():
                raise RuntimeError(f"Consolidated deployment controller is missing from the kit: {deployment_controller}")
            while True:
                print("\n====================================================", flush=True)
                print("APPLICATION DEPENDENCY INSTALLATION — MAIN WINDOW", flush=True)
                print("All npm dependencies and native-module checks run here.", flush=True)
                print("====================================================", flush=True)
                dep_args = [ps, "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                            str(deployment_controller), "-Action", "Dependencies",
                            "-Source", str(source), "-LogFile", str(dependency_log)]
                dep_result = subprocess.run(dep_args, cwd=str(source))
                if dep_result.returncode == 0:
                    print("APPLICATION DEPENDENCIES: ALL VERIFIED", flush=True)
                    break
                print(f"\nAPPLICATION DEPENDENCY INSTALLATION FAILED (exit {dep_result.returncode}).", flush=True)
                if dependency_log.is_file():
                    print(f"Full dependency log: {dependency_log}", flush=True)
                    try:
                        print("\n".join(dependency_log.read_text(encoding="utf-8", errors="replace").splitlines()[-18:]))
                    except OSError:
                        pass
                print_manual_install_url("npm application dependencies / better-sqlite3")
                if input("Press R to retry dependency installation in THIS window, or Q to stop and retain the checkout: ").strip().lower() != "r":
                    raise RuntimeError("Application dependencies are incomplete. Checkout and diagnostic logs remain inside the selected installation directory.")

            deployment_controller = kit_file("Invoke-AJ-Deployment.ps1")
            build_log = work_root / "windows-build.log"
            args = ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(deployment_controller),
                    "-Action", "Build", "-Source", str(source), "-LogFile", str(build_log),
                    "-NetworkConfigPath", str(network_config_path)]
            print("\nAll mandatory prerequisites and application dependencies are ready.", flush=True)
            print("Website URL and port allocation are configured.", flush=True)
            creation_flag = getattr(subprocess, "CREATE_NEW_CONSOLE", 0x00000010)
            build_proc = subprocess.Popen([ps, *args], creationflags=creation_flag, cwd=str(source))
            status_file = work_root / "windows-build.exit"
            import time
            while not status_file.exists():
                if build_proc.poll() is not None:
                    detail = ""
                    if build_log.is_file():
                        try:
                            detail = "\n".join(build_log.read_text(encoding="utf-8", errors="replace").splitlines()[-30:])
                        except OSError:
                            pass
                    raise RuntimeError(f"Build-only PowerShell window exited with code {build_proc.returncode} before writing its result marker. Log: {build_log}\n{detail or 'Inspect the PowerShell error displayed in the build window.'}")
                time.sleep(1)
            status = status_file.read_text(encoding="utf-8").strip()
            build_proc.wait()
            if status != "0" or build_proc.returncode not in (0, None):
                detail = ""
                if build_log.is_file():
                    try:
                        detail = "\n".join(build_log.read_text(encoding="utf-8", errors="replace").splitlines()[-30:])
                    except OSError:
                        pass
                raise RuntimeError(f"Windows production build failed with exit code {status}. Log: {build_log}\n{detail}")
        else:
            # the local certificate before build if the repository has no PEMs.
            host = (local_network or {}).get("hostname", "localhost")
            host_file_slug = re.sub(r"[^a-z0-9.-]", "-", str(host).lower()).strip(".") or "aj-host"
            certdir = source / "server" / ".runtime-cert"
            tls_material_dir = certdir / "tls"
            cert = tls_material_dir / f"{host_file_slug}-tls-cert.pem"
            key = tls_material_dir / f"{host_file_slug}-tls-key.pem"
            windows_ca = tls_material_dir / f"{host_file_slug}-local-root-ca.pem"
            tls_mode = "local"  # Local deployment uses a locally trusted hostname/IP certificate, including LAN mode.
            tls_generator = stage_hostname_tls_generator(host, work_root)

            # GitHub contains development/test PEMs from the maintainer laptop.
            # They are NEVER deployment inputs. Remove only AJ's known generated
            # TLS artifacts from the fresh checkout, then issue a new per-deployment
            # CA + leaf key/certificate for the hostname collected in this run.
            certdir = source / "server" / ".runtime-cert"
            certdir.mkdir(parents=True, exist_ok=True)
            tls_material_dir = certdir / "tls"
            tls_material_dir.mkdir(parents=True, exist_ok=True)
            stale_tls_names = {
                "ajtrade.pem", "ajtrade-key.pem", "ajtrade.csr", "ajtrade-cert-ext.cnf",
                "ajtrade.srl", f"{host_file_slug}-local-root-ca.pem", f"{host_file_slug}-local-root-ca-key.pem",
                "aj-local-root-ca.pem", "aj-local-root-ca-key.pem",
            }
            # GitHub/template TLS material is never a deployment input. Clear
            # only certificate-like files in the two AJ runtime TLS directories;
            # preserve non-TLS runtime state such as first-run-launch-token.txt.
            tls_suffixes = {".pem", ".key", ".csr", ".srl", ".p12", ".pfx", ".cnf"}
            removed_tls = []
            for tls_folder in (certdir, tls_material_dir):
                for stale_path in tls_folder.iterdir():
                    if stale_path.is_file() or stale_path.is_symlink():
                        if stale_path.name in stale_tls_names or stale_path.suffix.lower() in tls_suffixes:
                            stale_path.unlink()
                            removed_tls.append(str(stale_path.relative_to(source)).replace("\\", "/"))
            print("[TLS] Removed GitHub/template TLS artifacts before provisioning: " +
                  (", ".join(removed_tls) if removed_tls else "none present"), flush=True)

            # Linux must obtain explicit consent to trust the newly generated CA.
            # This is a native Linux trust-store operation via sudo; never invoke
            # represented as trusted, so stop before building or starting services.
            if sys.platform.startswith("linux"):
                print("\n[TLS] A NEW AJ AlgoHomes root certificate will be generated for this deployment.", flush=True)
                print("[TLS] Install it in this Linux server's system trust store (/usr/local/share/ca-certificates)?", flush=True)
                print("[TLS] This enables Linux applications and browsers using the Linux trust store to validate the selected HTTPS hostname.", flush=True)
                trust_choice = input("[TLS] Install the newly generated SSL root certificate now? [Y/n]: ").strip().lower()
                if trust_choice not in ("", "y", "yes"):
                    raise RuntimeError("Linux SSL root-certificate installation was declined. Deployment stopped before application build/startup.")
                # Remove only the prior AJ-managed root CA from Linux trust before
                # installing this deployment's newly generated root. Do not touch
                old_aj_ca = Path("/usr/local/share/ca-certificates") / f"aj-algohomes-{host_file_slug}-local-root-ca.crt"
                legacy_aj_ca = Path("/usr/local/share/ca-certificates/aj-algohomes-local-root-ca.crt")
                run(["sudo", "rm", "-f", str(old_aj_ca), str(legacy_aj_ca)])
                run(["sudo", "update-ca-certificates", "--fresh"])
                print("[TLS] Previous AJ-managed Linux root CA removed; system trust links refreshed.", flush=True)

            print(f"TLS key/certificate and matching CA validation: generating a FRESH {tls_mode} HTTPS certificate for {host}...", flush=True)
            tls_args = [str(uv_python), str(tls_generator), "--host", str(host), "--root", str(source), "--mode", tls_mode]
            if local_network.get("host_aliases"):
                tls_args.extend(["--aliases", ",".join(local_network["host_aliases"])])
            run(tls_args, cwd=source)

            if not (cert.is_file() and key.is_file() and windows_ca.is_file()):
                raise RuntimeError("TLS provisioning did not produce the fresh leaf certificate, private key, and matching root CA.")
            # Keep a root-level hostname-specific copy for the shared proxy route.
            # The backend continues to read its active pair from server/.runtime-cert/tls.
            host_file_slug = re.sub(r"[^a-z0-9.-]", "-", str(host).lower()).strip(".") or "aj-host"
            active_key = certdir / f"{host_file_slug}-tls-key.pem"
            active_cert = certdir / f"{host_file_slug}-tls-cert.pem"
            shutil.copy2(key, active_key)
            shutil.copy2(cert, active_cert)
            try:
                active_key.chmod(0o600)
                active_cert.chmod(0o644)
            except OSError:
                pass
            print(f"[TLS] Active proxy PEMs for {host}: {active_key.name} + {active_cert.name}", flush=True)
            if sys.platform.startswith("linux"):
                # Do not trust the generator's success message alone. Verify the
                # exact newly-created CA chain against the active Linux CA bundle.
                ca_bundle = Path("/etc/ssl/certs/ca-certificates.crt")
                if not ca_bundle.is_file():
                    raise RuntimeError("Linux CA bundle is missing after certificate installation; HTTPS trust cannot be verified.")
                verify_tls = subprocess.run(
                    [shutil.which("openssl") or "openssl", "verify", "-CAfile", str(ca_bundle), str(active_cert)],
                    text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
                )
                if verify_tls.stdout:
                    print("[TLS] " + verify_tls.stdout.strip(), flush=True)
                if verify_tls.returncode != 0:
                    raise RuntimeError("The newly generated AJ certificate is NOT trusted by the Linux system CA bundle. update-ca-certificates did not install the matching new root CA.")
                print("[TLS] PASS: newly generated hostname certificate chains to the Linux system trust store.", flush=True)
            # current-user root store after explicit consent. Native Linux/Oracle
            if _is_wsl_environment():
                _install_wsl_windows_user_ca(windows_ca)
            if local_network.get("ingress_mode") == "https-443-direct":
                _configure_linux_direct_proxy_route(source, local_network)
            print("\\nInstalling locked npm application dependencies...", flush=True)
            npm_ci = subprocess.run(["npm", "ci", "--legacy-peer-deps"], cwd=str(source),
                                    text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            if npm_ci.stdout:
                print(npm_ci.stdout, end="" if npm_ci.stdout.endswith("\\n") else "\\n", flush=True)
            if npm_ci.returncode:
                npm_error = npm_ci.stdout or ""
                compiler_missing = any(not shutil.which(tool) for tool in ("make", "gcc", "g++"))
                native_compile_failure = bool(re.search(
                    r"node-gyp|gyp ERR!|make: \\*\\*\\*|make not found|g\\+\\+ not found|C\\+\\+ compiler",
                    npm_error, re.I
                ))
                if compiler_missing and native_compile_failure:
                    print(
                        "[ACTION] npm reports a native dependency needs source compilation. "
                        "Installing only build-essential (not a general OS upgrade), then retrying npm ci.",
                        flush=True
                    )
                    sudo = shutil.which("sudo")
                    if not sudo:
                        raise RuntimeError("Native npm dependency needs a compiler toolchain, but sudo is unavailable.")
                    run([sudo, "apt-get", "update"])
                    run([sudo, "apt-get", "install", "-y", "--no-upgrade", "build-essential"])
                    npm_ci = subprocess.run(["npm", "ci", "--legacy-peer-deps"], cwd=str(source),
                                            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
                    if npm_ci.stdout:
                        print(npm_ci.stdout, end="" if npm_ci.stdout.endswith("\\n") else "\\n", flush=True)
                if npm_ci.returncode:
                    raise RuntimeError(
                        f"npm application dependency installation failed (exit {npm_ci.returncode}). "
                        "The installer did not upgrade the OS. Review the npm error above; the workspace is retained."
                    )
            run(["npm", "run", "build"], cwd=source)

        if not (source / "dist" / "index.html").is_file():
            raise RuntimeError("Build failed: dist/index.html missing.")
        local_tls_dir = source / "server" / ".runtime-cert" / "tls"
        expected_local_key = local_tls_dir / tls_name_report["key_file"]
        expected_local_cert = local_tls_dir / tls_name_report["certificate_file"]
        if not (expected_local_key.is_file() and expected_local_cert.is_file()):
            raise RuntimeError(
                "Application build did not produce the hostname-specific local TLS pair. "
                f"Expected: {expected_local_key.name} and {expected_local_cert.name}. "
                "Check server/utils/generate-local-tls.mjs and the build log."
            )
        try:
            if os.name != "nt":
                os.chmod(expected_local_key, 0o600)
                os.chmod(expected_local_cert, 0o644)
        except OSError:
            pass
        print(f"[LOCAL TLS] VERIFIED: {expected_local_key.relative_to(source)}", flush=True)
        print(f"[LOCAL TLS] VERIFIED: {expected_local_cert.relative_to(source)}", flush=True)
        if os.name == "nt" and local_network.get("ingress_mode") == "https-443-direct":
            windows_route_report = _configure_windows_direct_proxy_route(source, local_network, tls_name_report)
            if windows_route_report:
                source_config_report.setdefault("patched_files", []).append(windows_route_report)
        copy_support(source)
        receipt = {
            "kit_version": KIT_VERSION,
            "repository": repo, "branch": BRANCH, "source_commit": source_commit,
            "source_contract": source_contract_report,
            "installed_at": dt.datetime.now().astimezone().isoformat(),
            "installation_directory": str(dest), "node": nodever,
            "scripts_excluded": True, "docs_excluded": True,
            "runtime": "node ajalgohomes.js -start production", "vite_started": False,
            "source": "Application source downloaded from the configured repository",
            "deployment_configuration": source_config_report,
            "primary_admin_email": local_network.get("primary_admin_email"),
            "first_run_required": source_config_report.get("first_run", {}).get("required", False),
        }
        (source / "AJ-DEPLOYMENT-INSTALL-RECEIPT.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")

        # Keep promotion workspace inside dest. Linux applies the explicit
        backup_contents = []
        if os.name == "nt":
            # its optional dated ZIP is retained in dest and the old tree is clear.
            if had_existing_install:
                promotion_started = True
        elif had_existing_install:
            if destination_action == "backup":
                # The old tree was already moved before port allocation. Keep
                # the new .venv and deployment workspace out of that archive.
                if not backup_dir or not backup_dir.is_dir():
                    raise RuntimeError("The confirmed old-installation backup is missing; refusing to promote a new application.")
                print(f"[BACKUP] Previous installation is safely archived at: {backup_dir}", flush=True)
            elif destination_action in ("overwrite", "delete"):
                # Old files were already cleared before port allocation.
                print(f"[{destination_action.upper()}] Confirmed old-directory cleanup was completed before port allocation.", flush=True)

        # Promote the exported source contents into the selected directory.
        for item in list(source.iterdir()):
            target = dest / item.name
            if target.exists():
                if target.is_dir() and not target.is_symlink():
                    shutil.rmtree(target)
                else:
                    target.unlink()
            shutil.move(str(item), str(target))

        _write_aj_install_marker(dest)

        if backup_dir:
            preserved = preserve_user_data(backup_dir, dest)
        else:
            preserved = []

        # The freshly cloned GitHub source is authoritative for ajalgohomes.js.
        # Never overwrite it with a stale deployment-kit snapshot.
        if not (dest / "ajalgohomes.js").is_file():
            raise RuntimeError("The freshly deployed GitHub source does not contain ajalgohomes.js; refusing to substitute a bundled copy.")
        # launcher transformations, Linux /proc inspection setup, or Linux proxy
        # Runtime configuration is applied only to the selected platform.
        if sys.platform.startswith("linux"):
            _configure_linux_launcher_runtime(dest / "ajalgohomes.js")
            _configure_linux_privileged_proc_inspection(dest / "ajalgohomes.js")
            _configure_linux_proxy_runtime(dest / "proxy-server.js")
            _patch_linux_launcher_supervisor_pid_null_safety(dest / "ajalgohomes.js")
            _installed_launcher = subprocess.run(
                [shutil.which("node") or "node", "--check", str(dest / "ajalgohomes.js")],
                text=True, capture_output=True, timeout=30
            )
            if _installed_launcher.returncode:
                raise RuntimeError("Final installed Linux production launcher syntax check failed: " + (_installed_launcher.stderr or _installed_launcher.stdout))
            _installed_launcher_text = (dest / "ajalgohomes.js").read_text(encoding="utf-8")
            if re.search(r"(?<![?.])(?:previousManagedBackend|finalManagedBackend|finalBackendListener|managed|reused|backendListener|proxyListener|remainingListener|listener)\.(?:supervisor|listener)?\.?pid\b", _installed_launcher_text):
                raise RuntimeError("Final installed Linux production launcher still contains an unguarded nullable PID read.")
        elif os.name == "nt":
            pass
        else:
            raise RuntimeError("Unsupported deployment platform; no platform-specific runtime changes were applied.")

        required_after = (dest / "dist" / "index.html", dest / "package.json", dest / "proxy-server.js", dest / "ajalgohomes.js")
        missing = [str(path) for path in required_after if not path.is_file()]
        if missing:
            raise RuntimeError("Post-install validation failed; missing: " + ", ".join(missing))
        installed_pkg = json.loads((dest / "package.json").read_text(encoding="utf-8"))
        if not installed_pkg.get("scripts", {}).get("start:production"):
            raise RuntimeError("Installed production start script is missing.")

        if local_network.get("ingress_mode") == "shared-existing-aj-proxy":
            shared_proxy_manifest = configure_shared_proxy(local_network, dest)
            activate_shared_proxy(local_network, shared_proxy_manifest)

        # Start the production stack only after successful build, promotion and
        # post-install validation. The helper detaches the supervisor, verifies
        # backend + HTTPS readiness, opens first-run setup, then returns to menu.
        runtime_launcher = dest / "ajalgohomes.js"
        if not runtime_launcher.is_file():
            raise RuntimeError(f"Single-file production launcher is missing after promotion: {runtime_launcher}")
        if sys.platform.startswith("linux"):
            # such as /usr/AjAlgoHomes. Resolve and verify native Linux Node.
            node_runtime = shutil.which("node")
            if not node_runtime:
                raise RuntimeError(
                    "Native Linux Node.js was not found. Install Node.js 24 LTS from the Linux package repository."
                )
            try:
                node_platform = subprocess.check_output(
                    [node_runtime, "-p", "process.platform"],
                    text=True, stderr=subprocess.STDOUT, timeout=10
                ).strip()
            except (OSError, subprocess.SubprocessError) as exc:
                raise RuntimeError(
                    f"Native Linux Node.js could not be executed ({node_runtime}): {exc}"
                ) from exc
            if node_platform != "linux":
                raise RuntimeError(
                    f"Refusing non-Linux Node.js runtime: {node_runtime} reports "
                    f"process.platform={node_platform!r}. Install native Linux Node.js."
                )
            print(f"[RUNTIME] Verified native Linux Node.js: {node_runtime} (process.platform=linux)", flush=True)
            # still resolve npm.cmd/cmd.exe from those entries even when its own
            # executable is native Linux Node. Build a Linux-only runtime PATH and
            # explicitly validate the npm shim before starting production.
            native_node_dir = str(Path(node_runtime).resolve().parent)
            original_path_entries = os.environ.get("PATH", "").split(os.pathsep)
            linux_path_entries = []
            for entry in original_path_entries:
                entry = entry.strip()
                if not entry or "\\" in entry or re.match(r"^[A-Za-z]:", entry):
                    continue
                normalized = str(Path(entry).resolve()) if entry.startswith("/") else entry
                if normalized.startswith("/mnt/") or normalized.startswith("/run/desktop/" ):
                    continue
                if normalized not in linux_path_entries:
                    linux_path_entries.append(normalized)
            # Native system paths are retained even if the inherited PATH was
            for entry in (native_node_dir, "/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"):
                if entry not in linux_path_entries:
                    linux_path_entries.insert(0, entry)
            linux_runtime_env = os.environ.copy()
            linux_runtime_env["PATH"] = os.pathsep.join(linux_path_entries)
            linux_runtime_env["npm_config_script_shell"] = "/bin/sh"
            linux_runtime_env["NPM_CONFIG_SCRIPT_SHELL"] = "/bin/sh"
            linux_runtime_env.pop("COMSPEC", None)
            linux_runtime_env.pop("PATHEXT", None)
            native_npm = shutil.which("npm", path=linux_runtime_env["PATH"])
            if not native_npm or native_npm.lower().endswith((".cmd", ".bat", ".exe")):
                raise RuntimeError(
                    "Native Linux npm was not found on the deployment PATH. Install npm with the Node.js Linux package."
                )
            npm_check = subprocess.run(
                [native_npm, "--version"], cwd=str(dest), env=linux_runtime_env,
                text=True, capture_output=True, timeout=20
            )
            if npm_check.returncode != 0:
                raise RuntimeError(
                    f"Native Linux npm could not be executed ({native_npm}): "
                    f"{(npm_check.stdout or '') + (npm_check.stderr or '')}".strip()
                )
            print(f"[RUNTIME] Verified native Linux npm: {native_npm} (npm {npm_check.stdout.strip()})", flush=True)
            # Provision a separate capability-limited Node copy only when this
            # deployment starts its own proxy. A validated shared AJ proxy owns
            # ingress already and must not trigger an unnecessary capability setup.
            if local_network.get("ingress_mode") == "shared-existing-aj-proxy":
                print("[HTTPS 443] Existing validated shared AJ proxy selected; no separate privileged proxy runtime is needed.", flush=True)
            else:
                linux_runtime_env["AJ_HTTPS_PROXY_NODE"] = _prepare_linux_https_proxy_runtime(node_runtime)
        else:
            node_runtime = shutil.which("node.exe") or shutil.which("node")
            linux_runtime_env = None
            if not node_runtime:
                raise RuntimeError("Node.js is required to run ajalgohomes.js.")
        print("\n====================================================", flush=True)
        print("AJ ALGOHOMES — PRODUCTION SERVICE STARTUP", flush=True)
        print("====================================================", flush=True)
        print("Application directory :", dest, flush=True)
        print("Start command          : node ajalgohomes.js -start production", flush=True)
        print("Launcher               : ajalgohomes.js", flush=True)
        print("Backend/API port       :", local_network.get("backend_port"), flush=True)
        print("Frontend port          :", local_network.get("frontend_port"), "(built assets; Vite dev server is not started)", flush=True)
        print("HTTPS ingress          :", local_network.get("origin"), flush=True)
        print("Ingress mode           :", local_network.get("ingress_mode"), flush=True)
        print("The runtime launcher starts a detached Node production supervisor, verifies backend + HTTPS readiness,")
        print("opens the first-run SuperAdmin setup page, prints the first-time setup checklist,")
        print("and returns to this deployment menu without Ctrl+C. Services continue in the background.", flush=True)
        print("====================================================", flush=True)
        network_config_path = work_root / "deployment-network.json"
        runtime_args = [str(node_runtime), str(dest / "ajalgohomes.js"), "-start", "production"]
        browser_receipt = dest / "server" / ".runtime-cert" / "browser-launch.json"
        try:
            browser_receipt.unlink(missing_ok=True)
        except OSError as receipt_error:
            print(f"[BROWSER WARNING] Could not clear the previous browser receipt: {receipt_error}", flush=True)
        if local_network.get("ingress_mode") == "shared-existing-aj-proxy":
            runtime_args.append("--shared-proxy")
        if local_network.get("local_test_fallback"):
            runtime_args.append("--local-test-fallback")
        if local_network.get("first_run_setup_token"):
            launch_token_file = dest / "server" / ".runtime-cert" / "first-run-launch-token.txt"
            launch_token_file.parent.mkdir(parents=True, exist_ok=True)
            token_tmp = launch_token_file.with_name("." + launch_token_file.name + ".tmp")
            token_value = str(local_network["first_run_setup_token"]).strip() + "\n"
            token_tmp.write_text(token_value, encoding="utf-8")
            os.chmod(token_tmp, 0o600)
            os.replace(token_tmp, launch_token_file)
            recovery_token_file = dest / ".logs" / "first-run-launch-token.txt"
            recovery_token_file.parent.mkdir(parents=True, exist_ok=True)
            recovery_tmp = recovery_token_file.with_name("." + recovery_token_file.name + ".tmp")
            recovery_tmp.write_text(token_value, encoding="utf-8")
            os.chmod(recovery_tmp, 0o600)
            os.replace(recovery_tmp, recovery_token_file)
            print(f"[FIRST RUN] Primary token: {launch_token_file}", flush=True)
            print(f"[FIRST RUN] Protected recovery copy: {recovery_token_file}", flush=True)
            print("[FIRST RUN] Both token copies are retained until successful SuperAdmin registration, then removed automatically.", flush=True)
            runtime_args.extend(["--first-run-token-file", str(launch_token_file)])
            local_network["first_run_setup_token"] = None
        if network_config_path.is_file():
            try:
                network_config = json.loads(network_config_path.read_text(encoding="utf-8-sig"))
                selected_origin = network_config.get("origin")
                if selected_origin:
                    runtime_args.extend(["--origin", str(selected_origin)])
                for key, flag in (("backend_port", "--backend-port"), ("https_port", "--https-port"), ("frontend_port", "--frontend-port")):
                    if network_config.get(key): runtime_args.extend([flag, str(network_config[key])])
            except (OSError, json.JSONDecodeError) as config_error:
                raise RuntimeError(f"The selected local proxy URL configuration could not be read: {config_error}") from config_error
        _r14_prestart_validation(dest, local_network)
        runtime_result = run(runtime_args, cwd=dest, capture=False, check=False, show_command=False,
                             env=linux_runtime_env if sys.platform.startswith("linux") else None)
        if runtime_result.returncode == 130:
            print("AJ AlgoHomes production services were stopped by the operator.", flush=True)
            return
        if runtime_result.returncode != 0:
            raise RuntimeError(
                "Production service startup/readiness check failed. "
                "Inspect the .logs\\backend.log file inside the selected installation directory."
            )
        runtime_url = str(local_network.get("origin") or "").strip()
        if not runtime_url:
            raise RuntimeError("The selected application URL is missing from the deployment configuration.")

        if sys.platform.startswith("linux"):
            install_linux_management_command(dest)
            print("\\nPOST-DEPLOYMENT PRODUCTION STATUS", flush=True)
            status_result = run(
                ["sudo", "/usr/local/bin/ajalgohomes", "-status"],
                cwd=dest, capture=False, check=False, show_command=False
            )
            if status_result.returncode != 0:
                print("[WARNING] The management command is installed, but the immediate status report returned a non-zero exit code.", flush=True)

        # The AJ-server launcher normally opens the browser after HTTPS readiness.
        # If it reused an already-running service, or its browser hand-off failed,
        # the deployment engine performs one explicit fallback after readiness.
        browser_state = {}
        try:
            if browser_receipt.is_file():
                browser_state = json.loads(browser_receipt.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as receipt_error:
            print(f"[BROWSER WARNING] Browser receipt could not be read: {receipt_error}", flush=True)
        fallback_url, first_run_pending = _first_run_browser_url(runtime_url, dest)
        if _is_headless_linux_server():
            ingress_ok, ingress_detail = _verify_local_https_ingress(runtime_url)
            if ingress_ok:
                print(f"[PASS] HTTPS ingress probe: {ingress_detail}", flush=True)
            else:
                print(f"[WARNING] HTTPS ingress probe did not pass: {ingress_detail}", flush=True)
                print("[INFO] The AJ launcher has completed its own production readiness checks; verify cloud firewall/security-list TCP 443 and public DNS if remote access fails.", flush=True)
            print("[REMOTE BROWSER] This Linux server has no desktop GUI. Do not expect Chrome/Firefox to open on the server.", flush=True)
            print(f"[REMOTE BROWSER] Open this URL from your workstation: {fallback_url}", flush=True)
            print("[REMOTE BROWSER] Public access requires the domain's public DNS A/AAAA record to point to this server and inbound TCP 443 to be allowed by the cloud firewall/security list.", flush=True)
            if first_run_pending:
                print("[REMOTE BROWSER] This is the one-time SuperAdmin setup URL. Treat its aj_setup token as a secret and do not share it.", flush=True)
        elif browser_state.get("opened") is True:
            print(f"[PASS] Website opened in browser: {browser_state.get('url') or runtime_url}", flush=True)
        elif _open_deployed_website(fallback_url):
            print(f"[PASS] Browser opened by deployment fallback: {fallback_url}", flush=True)
            if first_run_pending:
                print("[INFO] First-time SuperAdmin setup URL opened. Complete the account creation in your browser.", flush=True)
        else:
            print(f"[NOTICE] Automatic browser launch was unavailable. Open this URL manually: {fallback_url}", flush=True)
            if first_run_pending:
                print("[NOTICE] This is the tokenized first-time SuperAdmin setup URL; keep it private.", flush=True)

        # Post-deployment cleanup: archive known legacy shared-proxy backup
        # sidecars so the live proxy directory contains only active files.
        if local_network.get("ingress_mode") == "shared-existing-aj-proxy":
            proxy_root_for_cleanup = Path(str(local_network.get("shared_proxy_root") or "")).resolve()
            archived_sidecars = archive_loose_shared_proxy_backups(proxy_root_for_cleanup)
            if archived_sidecars:
                print(f"[CLEANUP] Archived {len(archived_sidecars)} legacy AJ proxy backup sidecar(s) under {proxy_root_for_cleanup / '.ajalgohomes-backups' / 'shared-proxy'}.", flush=True)
        # Workspace remains nested in the selected directory, even during cleanup.
        if not _remove_tree_with_retry(work_root):
            print(f"\nWARNING: application is installed and validated, but this temporary workspace is still locked: {work_root}")
            print("Close any process currently using this installation folder.")
            choice = input("Press R to retry cleanup, or C to keep the successful installation and clean it later: ").strip().lower()
            while choice == "r" and not _remove_tree_with_retry(work_root):
                choice = input("Still locked. Press R to retry or C to keep the successful installation: ").strip().lower()
            if choice != "c" and work_root.exists():
                print(f"Temporary workspace retained inside the selected directory: {work_root}")

        # Append deployment completion summary to the same consolidated log.
        # Do not create separate runtime/deployment report or readiness files.
        consolidated_log = dest / ".logs" / "backend.log"
        consolidated_log.parent.mkdir(parents=True, exist_ok=True)
        with consolidated_log.open("a", encoding="utf-8", newline="\n") as log:
            log.write(
                "\\n" + "=" * 60 + "\\n"
                "AJ INSTITUTIONAL DEPLOYMENT FINAL REPORT\\n"
                "Status: SUCCESS\\n"
                f"Application URL: {runtime_url}\\n"
                f"Installation: {dest}\\n"
                f"Deployment support: {dest / 'deployment-kit'}\\n"
                f"Python environment: {dest / '.venv'} (deployment helper)\\n"
                f"Node runtime: system Node.js {nodever} (not virtualized)\\n"
                f"HTTPS port: {local_network.get('https_port')}\\n"
                f"Frontend port: {local_network.get('frontend_port')}\\n"
                f"Backend port: {local_network.get('backend_port')}\\n"
                "Production services: HEALTH-CHECKED\\n"
                "Vite development server: NOT STARTED\\n"
                f"Consolidated log: {consolidated_log}\\n"
                + "=" * 60 + "\\n"
            )
        print(
            f"\nINSTALLATION COMPLETE\nApplication: {runtime_url}\nInstall location: {dest}\n"
            "Application build: complete | HTTPS services: ready\n"
            "Complete the one-time SuperAdmin setup: create and confirm the password, then configure at least one broker API.\n"
            f"Production services continue in the background. Manage with: sudo ajalgohomes -status / -start production / -stop\n"
            "The deployment menu is ready for another operation."
        )
    except Exception:
        if shared_proxy_manifest:
            if shared_proxy_manifest.get("restartAttempted"):
                print(
                    "\n[SAFETY] Shared-proxy restart was attempted. Updated proxy source and route configuration "
                    "were retained with timestamped backups; automatic rollback was skipped to avoid changing "
                    "files underneath a proxy process that may already be running.",
                    flush=True
                )
            else:
                rollback_shared_proxy(shared_proxy_manifest)
        # If promotion began, restore the previous app files from the in-path backup.
        if backup_dir and backup_dir.is_dir() and promotion_started and not (shared_proxy_manifest and shared_proxy_manifest.get("restartAttempted")):
            print(f"\nDeployment did not complete. Restoring the previous application from its backup: {backup_dir}")
            for item in list(backup_dir.iterdir()):
                target = dest / item.name
                if target.exists():
                    if target.is_dir() and not target.is_symlink():
                        shutil.rmtree(target)
                    else:
                        target.unlink()
                shutil.move(str(item), str(target))
            try:
                backup_dir.rmdir()
                backup_dir.parent.rmdir()
            except OSError:
                pass
            print("Previous application files restored. New deployment workspace remains inside the selected directory.")
        elif backup_dir and backup_dir.is_dir() and promotion_started and shared_proxy_manifest and shared_proxy_manifest.get("restartAttempted"):
            print(
                "[SAFETY] Keeping the newly promoted application in place because the shared proxy route now "
                "references its certificate and backend configuration. Previous application backup remains at: "
                + str(backup_dir),
                flush=True
            )
        if work_root and work_root.exists():
            print(f"Deployment workspace retained: {work_root}")
        raise

def hosted_deploy():
    if not shutil.which("ssh") or not shutil.which("scp"):
        raise RuntimeError("OpenSSH client (ssh and scp) is required on the computer running this kit.")
    repo=selected_repository()
    host=input("Hosted Linux server hostname or IP: ").strip()
    user=input("SSH username: ").strip()
    port=input("SSH port [22]: ").strip() or "22"
    dest=input("Remote installation directory [/usr/AjAlgoHomes]: ").strip() or "/usr/AjAlgoHomes"
    if not host or not user: raise RuntimeError("Server and SSH username are required.")
    if not port.isdigit() or not 1<=int(port)<=65535: raise RuntimeError("Invalid SSH port.")
    if not dest.startswith("/") or dest=="/": raise RuntimeError("Remote path must be an absolute non-root path.")
    target=f"{user}@{host}"
    website_raw=input("Public HTTPS website hostname/URL (must resolve to this server): ").strip()
    if not website_raw: raise RuntimeError("A public HTTPS website hostname is required for hosted deployment.")
    website_config = parse_https_origin(website_raw, require_public_hostname=True)
    website_host = website_config["hostname"]
    contact_email=input("TLS certificate contact email: ").strip()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$",contact_email): raise RuntimeError("A valid TLS contact email is required.")
    print(f"\nHosted target: {target}:{port}\nDestination: {dest}\nPreparing application source...")
    kit=KIT_ROOT
    helper=kit_file("Remote-Hosted-Deploy.py")
    if not helper.is_file(): raise RuntimeError("Remote-Hosted-Deploy.py is missing from the kit.")
    ts=stamp()
    with tempfile.TemporaryDirectory(prefix="aj-hosted-kit-") as td:
        archive=Path(td)/"aj-kit-support.tar.gz"
        with tarfile.open(archive,"w:gz") as tf:
            for item in support_files():
                if item.name != "Remote-Hosted-Deploy.py": tf.add(item,arcname=item.name)
        remote_helper=f"/tmp/aj-remote-deploy-{ts}.py"
        remote_archive=f"/tmp/aj-kit-support-{ts}.tar.gz"
        run(["scp","-P",port,str(helper),f"{target}:{remote_helper}"])
        run(["scp","-P",port,str(archive),f"{target}:{remote_archive}"])
        remote_cmd="python3 "+ " ".join(__import__("shlex").quote(x) for x in
            [remote_helper,repo,BRANCH,dest,remote_archive,website_host,contact_email])
        run(["ssh","-tt","-p",port,target,remote_cmd])
    print(f"Hosted production deployment and HTTPS setup finished: {website_config['origin']}")

def audit_local(root,out):
    root=root.expanduser().resolve()
    if not root.is_dir(): raise RuntimeError(f"Project directory not found: {root}")
    out.mkdir(parents=True,exist_ok=True); ts=stamp(); rows=[]; env_names=set()
    skip={".git","node_modules","dist","coverage",".backups","__pycache__",".next",".cache","scripts","docs"}
    for cur,dirs,files in os.walk(root,topdown=True,followlinks=False):
        dirs[:]=[d for d in dirs if d.lower() not in skip and not (Path(cur)/d).is_symlink()]
        for name in sorted(files):
            p=Path(cur)/name; rel=p.relative_to(root).as_posix(); low=name.lower(); decision="INVENTORY"
            if p.is_symlink() or low in {".env",".npmrc","id_rsa","id_ed25519"} or p.suffix.lower() in {".pem",".key",".p12",".pfx",".db",".sqlite",".sqlite3",".log"} or (low.startswith(".env.") and low not in {".env.example",".env.template"}): decision="EXCLUDE/SECRET-REVIEW"
            elif any(x in low for x in ("backup",".bak",".unverified",".rename-backup")): decision="REVIEW"
            try: size=p.stat().st_size
            except OSError: size=-1
            rows.append({"path":rel,"size_bytes":size,"decision":decision})
            if p.suffix.lower() in {".js",".jsx",".ts",".tsx",".json",".py"} and 0<=size<2_000_000:
                try: env_names.update(re.findall(r"(?:process\.env|import\.meta\.env)\.([A-Za-z_][A-Za-z0-9_]*)",p.read_text(encoding="utf-8",errors="ignore")))
                except OSError: pass
    report={"generated_at":dt.datetime.now().astimezone().isoformat(),"project_root":str(root),"platform":platform.platform(),
            "files_inventoried":len(rows),"environment_variable_references":sorted(env_names),
            "notes":["Read-only developer audit; no project files modified or services started."]}
    (out/f"AJ-Audit-{ts}.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
    with (out/f"AJ-Audit-{ts}.csv").open("w",encoding="utf-8-sig",newline="") as f:
        w=csv.DictWriter(f,fieldnames=["path","size_bytes","decision"]); w.writeheader(); w.writerows(rows)
    (out/f"AJ-Audit-{ts}-report.md").write_text("# AJ Institutional Developer Audit\n\n"+"\n".join(f"- {k}: {v}" for k,v in report.items()),encoding="utf-8")
    print(f"\nAUDIT COMPLETE — read-only. Files inventoried: {len(rows)}\nReports: {out}")

def show_menu() -> int:
    """Display the five-option Linux deployment menu."""
    print("\n====================================================")
    print("          AJ ALGOHOMES - PRODUCTION DEPLOYMENT")
    print("====================================================")
    print("  1. Audit AjAlgoHomes")
    print("  2. Deploy AjAlgoHomes (Locally)")
    print("  3. Deploy AjAlgoHomes (Hosted Server)")
    print("  4. Diagnostics of Server")
    print("  5. Exit")
    print("====================================================")
    while True:
        try:
            choice = input("Select an option [1/2/3/4/5]: ").strip()
            if choice in ("1", "2", "3", "4", "5"):
                return int(choice)
            print("Invalid selection. Enter one number from 1 to 5.")
        except (EOFError, KeyboardInterrupt):
            print("\\nCancelled by user.")
            return 5



def _publish_write_env(path: Path, updates: dict[str, str]) -> None:
    lines = path.read_text(encoding="utf-8-sig", errors="replace").splitlines() if path.is_file() else []
    seen, output = set(), []
    for line in lines:
        m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=", line)
        key = m.group(1) if m else None
        if key in updates:
            if key not in seen:
                output.append(f"{key}={updates[key]}")
                seen.add(key)
        else:
            output.append(line)
    for key, value in updates.items():
        if key not in seen:
            output.append(f"{key}={value}")
    tmp = path.with_name(path.name + ".aj-r14.tmp")
    tmp.write_text("\n".join(output).rstrip() + "\n", encoding="utf-8")
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def publish_website_configuration() -> int:
    """Configure public DNS hostnames, TLS certificate and proxy routes for an installed Linux app."""
    if hasattr(os, "geteuid") and os.geteuid() != 0:
        raise RuntimeError("Run the Linux deployment menu with sudo/root to publish HTTPS, install certificates and create renewal hooks.")
    root_text = input(f"Installed AJ AlgoHomes directory [{DEFAULT_LINUX}]: ").strip() or str(DEFAULT_LINUX)
    root = Path(root_text).expanduser().resolve()
    launcher = root / "ajalgohomes.js"
    env_path = root / ".env"
    routes_path = root / "proxy-routes.json"
    if not launcher.is_file() or not env_path.is_file() or not routes_path.is_file():
        raise RuntimeError(f"A complete AJ installation (.env, ajalgohomes.js, proxy-routes.json) was not found at {root}.")
    env = _read_env_file(env_path)
    default_host = env.get("AJ_PUBLIC_HOST", "")
    host = (input(f"Primary public domain [{default_host}]: ").strip() or default_host).lower().rstrip(".")
    if not re.fullmatch(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+", host):
        raise RuntimeError("Enter a fully qualified public DNS hostname (not localhost or an IP address).")
    aliases = []
    default_www = "www." + host if not host.startswith("www.") else ""
    if default_www:
        ans = input(f"Add alias {default_www}? [Y/n]: ").strip().lower()
        if ans not in ("n", "no"):
            aliases.append(default_www)
    more = input("Other DNS aliases (comma-separated, optional): ").strip()
    if more:
        aliases.extend(x.strip().lower().rstrip(".") for x in more.split(",") if x.strip())
    aliases = list(dict.fromkeys(aliases))
    for alias in aliases:
        if not re.fullmatch(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+", alias):
            raise RuntimeError(f"Invalid DNS alias: {alias}")
    email = input("ACME certificate contact email (required for public certificate): ").strip()
    print("\nCERTIFICATE MODE")
    print("  1. Publicly trusted Let's Encrypt certificate (recommended for internet users)")
    print("  2. Private domain-specific CA certificate (testing / controlled clients only)")
    mode = input("Select [1/2]: ").strip()
    if mode not in ("1", "2"):
        raise RuntimeError("Select certificate mode 1 or 2.")
    names = [host] + aliases
    ip_aliases = []
    try:
        ip_aliases.append(_detect_lan_ipv4())
    except Exception:
        pass
    try:
        with urllib.request.urlopen("https://api.ipify.org", timeout=5) as response:
            public_candidate = response.read().decode().strip()
        import ipaddress
        if not ipaddress.ip_address(public_candidate).is_private:
            ip_aliases.append(public_candidate)
    except Exception:
        pass
    ip_aliases = list(dict.fromkeys(ip_aliases))
    if ip_aliases:
        print("Detected IP route candidates:", ", ".join(ip_aliases))
        include_ips = input("Add these IP addresses as proxy routes? [Y/n]: ").strip().lower()
        if include_ips not in ("n", "no"):
            names.extend(ip_aliases)
    slug = re.sub(r"[^a-z0-9.-]", "-", host).strip(".")
    cert_dir = root / "server" / ".runtime-cert"
    tls_dir = cert_dir / "tls"
    cert_dir.mkdir(parents=True, exist_ok=True)
    tls_dir.mkdir(parents=True, exist_ok=True)
    cert_path = cert_dir / f"{slug}-tls-cert.pem"
    key_path = cert_dir / f"{slug}-tls-key.pem"
    ca_path = tls_dir / f"{slug}-local-root-ca.pem"
    ca_key_path = tls_dir / f"{slug}-local-root-ca-key.pem"

    if mode == "1":
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise RuntimeError("A valid ACME contact email is required.")
        for name in [host] + aliases:
            public_dns_check(name)
        try:
            probe = socket.socket()
            probe.bind(("0.0.0.0", 80))
            probe.close()
        except OSError as exc:
            raise RuntimeError("TCP 80 is occupied. Existing service was preserved. Let's Encrypt HTTP-01 standalone validation needs port 80 reachable; configure an ACME webroot/reverse-proxy challenge or free port 80.") from exc
        sudo = shutil.which("sudo")
        if not sudo:
            raise RuntimeError("sudo is required to install/renew a public certificate.")
        certbot = shutil.which("certbot")
        if not certbot:
            if not shutil.which("apt-get"):
                raise RuntimeError("Certbot is missing and apt-get is unavailable. Install Certbot for this Linux distribution.")
            run([sudo, "apt-get", "update"])
            run([sudo, "apt-get", "install", "-y", "certbot"])
            certbot = shutil.which("certbot") or "/usr/bin/certbot"
        cmd = [sudo, certbot, "certonly", "--standalone", "--preferred-challenges", "http", "--non-interactive", "--agree-tos", "--email", email]
        for name in [host] + aliases:
            cmd.extend(["-d", name])
        run(cmd)
        live = Path("/etc/letsencrypt/live") / host
        if not (live / "fullchain.pem").is_file() or not (live / "privkey.pem").is_file():
            raise RuntimeError("Let's Encrypt did not create the expected certificate files.")
        run([sudo, "install", "-o", "root", "-g", "root", "-m", "0644", str(live / "fullchain.pem"), str(cert_path)])
        run([sudo, "install", "-o", "root", "-g", "root", "-m", "0640", str(live / "privkey.pem"), str(key_path)])
        print("[PASS] Publicly trusted Let's Encrypt certificate issued.")
        print("[INFO] Browsers do not need a private CA download for this certificate.")
        # Deploy hook copies renewed material to the active route paths.
        hook_dir = Path("/etc/letsencrypt/renewal-hooks/deploy")
        hook_dir.mkdir(parents=True, exist_ok=True)
        hook = hook_dir / f"ajalgohomes-{slug}.sh"
        hook_text = "#!/bin/sh\nset -eu\n" + f"install -o root -g root -m 0644 /etc/letsencrypt/live/{host}/fullchain.pem {shlex.quote(str(cert_path))}\n" + f"install -o root -g root -m 0640 /etc/letsencrypt/live/{host}/privkey.pem {shlex.quote(str(key_path))}\n"
        hook.write_text(hook_text, encoding="utf-8")
        hook.chmod(0o755)
    else:
        openssl = shutil.which("openssl")
        if not openssl:
            raise RuntimeError("OpenSSL is required for private test certificates.")
        if not ca_key_path.is_file() or not ca_path.is_file():
            run([openssl, "req", "-x509", "-new", "-nodes", "-newkey", "rsa:3072", "-sha256", "-days", "3650",
                 "-keyout", str(ca_key_path), "-out", str(ca_path), "-subj", f"/CN={host} Local Root CA",
                 "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-addext", "subjectKeyIdentifier=hash"])
        import ipaddress
        san = ",".join(("IP:" + name) if _is_ip_address(name) else ("DNS:" + name) for name in names)
        ext = tls_dir / f"{slug}-publish-san.cnf"
        ext.write_text("basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=" + san + "\nauthorityKeyIdentifier=keyid,issuer\n", encoding="ascii")
        csr = tls_dir / f"{slug}-publish.csr"
        run([openssl, "req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", str(key_path), "-out", str(csr), "-subj", f"/CN={host}"])
        run([openssl, "x509", "-req", "-in", str(csr), "-CA", str(ca_path), "-CAkey", str(ca_key_path), "-CAcreateserial", "-out", str(cert_path), "-days", "397", "-sha256", "-extfile", str(ext)])
        key_path.chmod(0o600); ca_key_path.chmod(0o600); cert_path.chmod(0o644); ca_path.chmod(0o644)
        sudo = shutil.which("sudo")
        if sudo:
            trust = Path("/usr/local/share/ca-certificates") / f"{slug}-local-root-ca.crt"
            run([sudo, "install", "-m", "0644", str(ca_path), str(trust)])
            run([sudo, "update-ca-certificates"])
        print("[INFO] Private CA is not publicly trusted. Every client device must import the CA certificate.")
        print(f"[CLIENT CA] Server file: {ca_path}")
        print(f"[CLIENT CA] FileZilla remote path: {ca_path}")
        print(f"[CLIENT CA] From Windows PowerShell (replace server/key as appropriate): scp -i C:\\path\\to\\ssh-key ubuntu@SERVER_PUBLIC_IP:{ca_path} $env:USERPROFILE\\Downloads\\{slug}-local-root-ca.pem")
        print(f"[CLIENT CA] Windows import: certutil -user -addstore Root .\\{slug}-local-root-ca.pem")
        print("[CLIENT CA] Firefox: Settings > Privacy & Security > Certificates > View Certificates > Authorities > Import; trust websites.")

    # Validate the generated cert for every name before changing the live route file.
    if mode == "1":
        verify_cert = cert_path
        verify_key = key_path
    else:
        verify_cert = cert_path
        verify_key = key_path
    openssl = shutil.which("openssl")
    for name in names:
        if mode == "1" and _is_ip_address(name):
            print(f"[WARNING] Public certificate does not cover direct IP {name}; use the DNS hostname for browser-trusted HTTPS.")
            continue
        if mode == "2" and _is_ip_address(name):
            result = subprocess.run([openssl, "verify", "-CAfile", str(ca_path), "-verify_ip", name, str(verify_cert)], capture_output=True, text=True)
        elif mode == "2":
            result = subprocess.run([openssl, "verify", "-CAfile", str(ca_path), "-verify_hostname", name, str(verify_cert)], capture_output=True, text=True)
        else:
            result = subprocess.run([openssl, "x509", "-in", str(verify_cert), "-noout", "-checkhost", name], capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError(f"Certificate hostname/IP validation failed for {name}: {(result.stderr or result.stdout).strip()}")

    cfg = json.loads(routes_path.read_text(encoding="utf-8-sig"))
    routes = cfg.get("routes")
    if not isinstance(routes, dict):
        raise RuntimeError("proxy-routes.json has no routes object; it was not modified.")
    old_route = routes.get(env.get("AJ_PUBLIC_HOST", "")) or routes.get(host)
    if not isinstance(old_route, dict):
        raise RuntimeError("Could not locate the existing primary application route; no route was changed.")
    backup = routes_path.with_name(f"proxy-routes.pre-publish-{stamp()}.json")
    shutil.copy2(routes_path, backup)
    backend_port = int(env.get("AJ_BACKEND_PORT", old_route.get("targetPort", 3001)))
    for name in names:
        existing = routes.get(name)
        if existing and existing.get("managedBy") not in ("AJ-Institutional-Deployment-Kit", "AJ-Institutional-Deployment-Kit-R14", "AJ-Temporary-WWW-Test-Fix"):
            raise RuntimeError(f"Existing unmanaged proxy route {name} was preserved; refusing to overwrite it.")
        route = dict(old_route)
        route.update({"targetHost": "127.0.0.1", "targetPort": backend_port,
                      "tlsKey": str(key_path.relative_to(root)), "tlsCert": str(cert_path.relative_to(root)),
                      "upstreamHostHeader": f"localhost:{backend_port}", "websocketHostHeader": name,
                      "websocketPaths": ["/ws/market"], "managedBy": "AJ-Institutional-Deployment-Kit-R14",
                      "deploymentPath": str(root)})
        routes[name] = route
    cfg["routes"] = routes
    cfg["updatedAt"] = dt.datetime.now().astimezone().isoformat()
    tmp = routes_path.with_suffix(".json.r14.tmp")
    tmp.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
    os.chmod(tmp, routes_path.stat().st_mode & 0o777)
    os.replace(tmp, routes_path)

    origins = ["https://" + name for name in names]
    auth_file = root / "server" / "uiauth" / "authRoutes.js"
    if auth_file.is_file():
        auth_text = auth_file.read_text(encoding="utf-8-sig")
        old_origin = '    const configuredValue = String(process.env.AJ_PUBLIC_ORIGIN || "").trim();'
        new_origin = '    const configuredValue = [process.env.AJ_PUBLIC_ORIGIN || "", process.env.AJ_ALLOWED_BROWSER_ORIGINS || ""].filter(Boolean).join(",").trim();'
        if old_origin in auth_text:
            auth_backup = auth_file.with_name(f"authRoutes.pre-r13-publish-{stamp()}.js")
            shutil.copy2(auth_file, auth_backup)
            auth_text = auth_text.replace(old_origin, new_origin, 1)
            auth_file.write_text(auth_text, encoding="utf-8")
            print("[PASS] Authentication origin allowlist now accepts configured apex/www origins.")
        elif new_origin not in auth_text:
            raise RuntimeError("Unsupported authRoutes.js origin policy. .env/routes were not yet updated; review the auth source before publishing aliases.")
    _publish_write_env(env_path, {"AJ_PUBLIC_ORIGIN": "https://" + host,
                                  "AJ_PUBLIC_HOST": host,
                                  "AJ_ALLOWED_BROWSER_ORIGINS": ",".join(origins),
                                  "PROXY_HOST": "0.0.0.0"})
    print("\n[PASS] Hostname routes updated:", ", ".join(names))
    print("[PASS] HTTPS proxy bind configured for all IPv4 interfaces (0.0.0.0).")
    print("[INFO] Proxy route reload is dynamic where AJ_MULTI_HOST_PROXY_V1 is installed.")
    try:
        import urllib.request
        with urllib.request.urlopen("https://api.ipify.org", timeout=5) as response:
            public_ip = response.read().decode().strip()
    except Exception:
        public_ip = input("Public IPv4 address assigned/routed to this server (if known): ").strip() or "not detected"
    print("[NETWORK] Detected public egress IP:", public_ip)
    print("[NETWORK] Listener target: 0.0.0.0:443 (all IPv4 interfaces).")
    print("[NETWORK] Ensure DNS A records for all hostnames point to the public IP, and cloud security-list/firewall permits inbound TCP 443 (and TCP 80 for ACME renewals).")
    print("[NETWORK] Public NAT/VNIC routing is provider-specific; wildcard bind does not create a public IP or open a cloud firewall.")
    print("[BACKUP] Previous routes:", backup)
    print("[NEXT] Run: sudo ajalgohomes -status")
    restart = input("Restart AJ AlgoHomes production services now to load the updated .env and auth origin policy? [Y/n]: ").strip().lower()
    if restart not in ("n", "no"):
        node = shutil.which("node") or "/usr/bin/node"
        stop = subprocess.run([node, str(launcher), "-stop"], cwd=root, text=True)
        if stop.returncode not in (0, 130):
            print("[WARNING] Stop command returned", stop.returncode, "; inspect status before retrying.")
        start = subprocess.run([node, str(launcher), "-start", "production"], cwd=root, text=True)
        if start.returncode:
            print("[WARNING] Production restart did not pass. Existing proxy may still be serving; inspect .logs/backend.log.")
        else:
            subprocess.run([node, str(launcher), "-status"], cwd=root, check=False)
    else:
        print("[INFO] Changes are written; restart later with: sudo ajalgohomes -stop && sudo ajalgohomes -start production")
    return 0

def show_runtime_status() -> int:
    """Read-only runtime diagnostics for the last/default installation."""
    if os.name == "nt":
        entered = input(f"Installation path for status check [{DEFAULT_WINDOWS}]: ").strip()
        install = Path(entered or str(DEFAULT_WINDOWS)).expanduser()
    else:
        install = DEFAULT_LINUX
    print("\nAJ ALGOHOMES - CURRENT PRODUCTION STATUS")
    print(f"Installation: {install}")
    bootstrap_state = install / "server" / "uiauth" / "data" / "first-run-bootstrap.json"
    launch_token = install / "server" / ".runtime-cert" / "first-run-launch-token.txt"
    if bootstrap_state.is_file():
        print("FIRST-RUN SUPERADMIN: PENDING")
        recovery_token = install / ".logs" / "first-run-launch-token.txt"
        print("SETUP TOKEN FILE:", "PRESENT (protected)" if launch_token.is_file() or recovery_token.is_file() else "MISSING - recovery required")
    else:
        print("FIRST-RUN SUPERADMIN: NOT PENDING / ALREADY CONSUMED")
    if not (install / "ajalgohomes.js").is_file():
        print("ajalgohomes.js was not found. No status command was run.")
        return 1
    node = shutil.which("node") or shutil.which("node.exe")
    if not node:
        print("Node.js was not found. No status command was run.")
        return 1
    print("\n[AJ ALGOHOMES] Application runtime status")
    app = run([node, str(install / "ajalgohomes"), "-status"], cwd=install, check=False)
    app_rc = app.returncode
    print("\n[AJ ALGOHOMES] Shared proxy status")
    proxy = run([node, str(install / "ajalgohomes"), "-status", "proxy"], cwd=install, check=False)
    print("\nBoth status reports are diagnostic only. No application or proxy process was started or stopped.")
    return app_rc or proxy.returncode



def _configure_linux_launcher_runtime_compatibility(launcher_path: Path) -> None:
    """Configure Linux ingress safety and bounded readiness.

    Kit 5.0 support bundles contain more than one formatting/implementation
    of the proxy-listener branch. Anchor to the listener declaration rather
    than matching an entire historical branch verbatim.
    """
    if not sys.platform.startswith("linux"):
        return
    text = launcher_path.read_text(encoding="utf-8")
    if "AJ_LINUX_PROC_SOCKET_OWNER_V1" in text:
        return

    guard = "\n".join([
        "",
        "    // Linux must never silently adopt an arbitrary HTTPS listener. Reuse is",
        "    // allowed only when the installer explicitly validated a native AJ shared proxy.",
        '    const verifiedExistingProxy = Number(proxyListener?.pid) > 1 && processMatches(proxyListener.pid, "proxy");',
        '    const launchedProxyInfo = Number(proxyStartedPid) > 0 ? processInfo(proxyStartedPid) : null;',
        '    const launchedProxyCommand = String(launchedProxyInfo?.commandLine || "").replace(/\\\\/g, "/").toLowerCase();',
        '    const expectedProxyScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();',
        '    let launchedProxyPidAlive = false; try { if (Number(proxyStartedPid) > 1) { process.kill(Number(proxyStartedPid), 0); launchedProxyPidAlive = true; } } catch {}',
        '    const launchedProxyCwdMatches = !!launchedProxyInfo?.cwd && path.resolve(launchedProxyInfo.cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();',
        '    const launchedProxyExe = String(launchedProxyInfo?.name || path.basename(launchedProxyInfo?.executablePath || "")).toLowerCase();',
        '    const verifiedNewProxy = launchedProxyPidAlive && !!launchedProxyInfo && launchedProxyCwdMatches && (launchedProxyCommand.includes(expectedProxyScript) || /^(?:https-proxy-node|node|node\\.exe)$/.test(launchedProxyExe));',
        '    if (!options["shared-proxy"] && proxyListener && !verifiedExistingProxy && !verifiedNewProxy) {',
        '      const owner = `${proxyListener?.name || "unknown"}; PID=${proxyListener?.pid || "unknown"}; ` +',
        '        `CWD=${proxyListener?.cwd || "unavailable"}; CommandLine=${proxyListener?.commandLine || "unavailable"}`;',
        "      throw new Error(",
        '        `Linux TCP ${httpsPort} became occupied after the installer selected its own HTTPS proxy. ` +',
        '        `Refusing to attach to an unrelated or unverified listener. Owner: ${owner}. ` +',
        '        `No process was stopped or modified. Free TCP ${httpsPort} for this Linux installation and rerun, ` +',
        '        `or explicitly select a validated native Linux AJ shared proxy during installation.`',
        "      );",
        "    }",
    ])
    if "Linux must never silently adopt an arbitrary HTTPS listener" not in text:
        anchor = re.compile(
            r'(const\s+proxyListener\s*=\s*getListener\(httpsPort\);\s*'
            r'let\s+proxyStartedPid\s*=\s*0;\s*if\s*\(proxyListener\)\s*\{)'
        )
        text, count = anchor.subn(lambda m: m.group(1) + guard, text, count=1)
        if count != 1:
            # Current AJ launcher layout declares proxyStartedPid before the
            # production-mode branch. Insert the same guard between the listener
            # lookup and its reuse branch; no service logic is otherwise changed.
            current_anchor = re.compile(
                r'(const\s+proxyListener\s*=\s*getListener\(httpsPort\);\s*)'
                r'(if\s*\(proxyListener\)\s*\{)'
            )
            text, count = current_anchor.subn(
                lambda m: m.group(1) + guard + "\n    " + m.group(2),
                text,
                count=1,
            )
        if count != 1:
            raise RuntimeError(
                "Unsupported ajalgohomes.js: could not locate the production proxy-listener branch "
                "after 'const proxyListener = getListener(httpsPort)'. No runtime file was modified."
            )

    # Probe the hostname selected for THIS deployment. The upstream launcher
    # defaulted to ajtrade.in, which caused a new local deployment to handshake
    # against the legacy hostname/certificate even after generating a valid PEM
    # pair for the user's selected hostname.
    readiness_host_old = 'function httpsResponds(port, hostname = "ajtrade.in", timeout = 3000) {'
    readiness_host_legacy = 'function httpsResponds(port, hostname = envValue(["AJ_PUBLIC_HOST"], "ajtrade.in"), timeout = 3000) {'
    readiness_host_new = 'function httpsResponds(port, hostname = verifyProxyRouteConfigured().hostname, timeout = 3000) {'
    if readiness_host_old in text:
        text = text.replace(readiness_host_old, readiness_host_new, 1)
    elif readiness_host_legacy in text:
        text = text.replace(readiness_host_legacy, readiness_host_new, 1)
    elif readiness_host_new not in text:
        raise RuntimeError(
            "Unsupported ajalgohomes.js: HTTPS readiness hostname default was not found. "
            "No runtime file was modified."
        )

    # Avoid public-DNS hairpin NAT during local production readiness.
    # Keep the selected hostname for TLS SNI and HTTP Host while connecting to loopback.
    readiness_marker = "AJ_LINUX_LOCAL_ORIGIN_READINESS_V1"
    if readiness_marker not in text:
        old_origin_healthy = 'function originHealthy(origin) {\n  const origins = String(origin).split(",").map(s => s.trim()).filter(Boolean);\n  if (origins.length === 0) return Promise.resolve(false);\n  return Promise.all(origins.map(o => requestUrl(o, 5000))).then(results => results.some(r => r));\n}'
        new_origin_healthy = '// AJ_LINUX_LOCAL_ORIGIN_READINESS_V1\nfunction originHealthy(origin) {\n  const origins = String(origin).split(",").map(s => s.trim()).filter(Boolean);\n  if (origins.length === 0) return Promise.resolve(false);\n  // Connect to the local HTTPS listener while retaining each origin hostname\n  // for TLS SNI and the HTTP Host header. Do not depend on public DNS hairpin NAT.\n  return Promise.all(origins.map(o => websiteReachable(o, "127.0.0.1", 5000))).then(results => results.some(r => r));\n}'
        if old_origin_healthy not in text:
            raise RuntimeError("Unsupported ajalgohomes.js: originHealthy implementation changed; local-loopback readiness patch was not applied.")
        text = text.replace(old_origin_healthy, new_origin_healthy, 1)

    if "const readinessTimeoutMs = IS_WIN ? 330000 : 90000;" not in text:
        deadline = re.compile(r'const\s+deadline\s*=\s*Date\.now\(\)\s*\+\s*330000\s*;')
        text, count = deadline.subn(
            'const readinessTimeoutMs = IS_WIN ? 330000 : 90000;\n  const deadline = Date.now() + readinessTimeoutMs;',
            text,
            count=1,
        )
        if count != 1:
            raise RuntimeError(
                "Unsupported ajalgohomes.js: production readiness deadline (330000 ms) was not found. "
                "No runtime file was modified."
            )

    if "within ${Math.round(readinessTimeoutMs / 1000)} seconds" not in text:
        text, count = re.subn(r'within 330 seconds', 'within ${Math.round(readinessTimeoutMs / 1000)} seconds', text, count=1)
        if count != 1:
            raise RuntimeError(
                "Unsupported ajalgohomes.js: production readiness timeout error message was not found. "
                "No runtime file was modified."
            )

    # Force the direct HTTPS proxy to accept connections arriving through every
    # IPv4 interface (loopback, LAN and cloud/NAT-facing NIC). The backend stays
    # private on 127.0.0.1; only the TLS proxy is externally reachable.
    if "AJ_LINUX_PROXY_BIND_ALL_IPV4_V1" not in text:
        bind_anchor = "PROXY_PORT: String(httpsPort)"
        if bind_anchor not in text:
            raise RuntimeError("Unsupported ajalgohomes.js: HTTPS proxy environment no longer exposes its configured port; wildcard bind was not applied.")
        text, bind_count = re.subn(
            r'PROXY_PORT: String\(httpsPort\)(?!, PROXY_HOST:)',
            'PROXY_PORT: String(httpsPort), PROXY_HOST: "0.0.0.0" /* AJ_LINUX_PROXY_BIND_ALL_IPV4_V1 */',
            text
        )
        if bind_count < 1:
            raise RuntimeError("Unsupported ajalgohomes.js: no proxy bind environment was updated.")

    # Linux only: use a dedicated Node copy carrying CAP_NET_BIND_SERVICE for
    # the HTTPS proxy process. The normal Node runtime (backend/installer) stays
    if "AJ_HTTPS_PROXY_NODE" not in text:
        proxy_launch = re.compile(
            r'(proxyStartedPid\s*=\s*(?:await\s+)?(?:launchDetached|launchProxyProcess)\(\s*)'
            r'process\.execPath'
            r'(\s*,\s*\[path\.join\(ROOT,\s*["\']proxy-server\.js["\']\)\])'
        )
        text, count = proxy_launch.subn(
            r'\1(!IS_WIN && process.env.AJ_HTTPS_PROXY_NODE ? process.env.AJ_HTTPS_PROXY_NODE : process.execPath)\2',
            text, count=1
        )
        if count != 1:
            raise RuntimeError(
                "Unsupported ajalgohomes.js: could not locate the independent HTTPS proxy launch command. "
                "No runtime file was modified."
            )

    # Older Kit 5.0 support-launcher revisions referenced undeclared proxyOut /
    # proxyErr variables after a bind failure, masking the real EACCES error.
    if "${proxyOut}" in text or "${proxyErr}" in text:
        text, count = re.subn(
            r'Review\s+\$\{proxyOut\}\s+and\s+\$\{proxyErr\}',
            'Review ${BACKEND_LOG}', text, count=1
        )
        if count != 1:
            raise RuntimeError(
                "Unsupported ajalgohomes.js: found an undeclared proxy log reference but could not repair it safely. "
                "No runtime file was modified."
            )

    # Linux ss can report a listening socket without exposing its PID (for
    # example under restricted proc/net visibility). Preserve the socket fact;
    # waitForProxy then verifies the exact child PID launched by this install.
    old_listener = r'''    const out = execFileSync("sh", ["-lc", `ss -ltnp 'sport = :${Number(port)}' 2>/dev/null`], { encoding: "utf8" });
    const m = out.match(/pid=(\d+)/);
    if (!m) return null;
    return processInfo(Number(m[1]));'''
    new_listener = '''    const out = execFileSync("sh", ["-lc", `ss -H -ltnp 'sport = :${Number(port)}' 2>/dev/null`], { encoding: "utf8" });
    const line = out.split(/\\r?\\n/).find(Boolean);
    if (!line) return null;
    const m = line.match(/pid=(\\d+)/);
    if (m) return processInfo(Number(m[1])) || { pid: Number(m[1]), name: "unknown", commandLine: "", cwd: "" };
    const fields = line.trim().split(/\\s+/);
    return { pid: 0, name: "unknown", commandLine: "", cwd: "", address: fields[3] || "" };'''
    if old_listener in text:
        text = text.replace(old_listener, new_listener, 1)
    else:
        current_listener = '    const out = execFileSync("ss", ["-ltnp", `sport = :${Number(port)}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });\n    const m = out.match(/pid=(\\d+)/);\n    if (!m) return null;\n    return processInfo(Number(m[1]));'
        if current_listener in text:
            text = text.replace(current_listener, new_listener, 1)
        elif new_listener not in text:
            raise RuntimeError("Unsupported ajalgohomes.js: Linux getListener implementation changed; no runtime file was modified.")

    # When ss confirms a listener but hides its PID, accept only the exact
    # detached child we launched AND a successful selected-host HTTPS probe.
    old_wait = '''      if (Number(listener.pid) === Number(pid) || processMatches(listener.pid, "proxy")) {
        if (await httpsResponds(port)) {'''
    new_wait = '''      const launchedInfo = Number(pid) > 0 ? processInfo(pid) : null;
      const launchedCommand = String(launchedInfo?.commandLine || "").replace(/\\\\/g, "/").toLowerCase();
      const expectedProxyScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();
      let launchedPidAlive = false;
      try { if (Number(pid) > 1) { process.kill(Number(pid), 0); launchedPidAlive = true; } } catch {}
      const launchedCwdMatches = !!launchedInfo?.cwd &&
        path.resolve(launchedInfo.cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();
      const launchedExe = String(launchedInfo?.name || path.basename(launchedInfo?.executablePath || "")).toLowerCase();
      const launchedChildVerified = launchedPidAlive && !!launchedInfo && launchedCwdMatches &&
        (launchedCommand.includes(expectedProxyScript) || /^(?:https-proxy-node|node|node\\.exe)$/.test(launchedExe));
      const ownsListener = Number(listener.pid) === Number(pid) ||
        (Number(listener.pid) > 0 && processMatches(listener.pid, "proxy")) ||
        (!Number(listener.pid) && launchedChildVerified);
      if (ownsListener) {
        if (await httpsResponds(port)) {'''
    if old_wait in text:
        text = text.replace(old_wait, new_wait, 1)
    elif new_wait not in text:
        raise RuntimeError("Unsupported ajalgohomes.js: waitForProxy ownership check changed; no runtime file was modified.")
    old_stable = '''          if (stableListener && (Number(stableListener.pid) === Number(pid) || processMatches(stableListener.pid, "proxy")) && await httpsResponds(port)) {
            return stableListener;
          }'''
    new_stable = '''          const stableInfo = Number(pid) > 0 ? processInfo(pid) : null;
          const stableCommand = String(stableInfo?.commandLine || "").replace(/\\\\/g, "/").toLowerCase();
          const stableExpectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();
          let stablePidAlive = false;
          try { if (Number(pid) > 1) { process.kill(Number(pid), 0); stablePidAlive = true; } } catch {}
          const stableCwdMatches = !!stableInfo?.cwd &&
            path.resolve(stableInfo.cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();
          const stableExe = String(stableInfo?.name || path.basename(stableInfo?.executablePath || "")).toLowerCase();
          const stableChildVerified = stablePidAlive && !!stableInfo && stableCwdMatches &&
            (stableCommand.includes(stableExpectedScript) || /^(?:https-proxy-node|node|node\\.exe)$/.test(stableExe));
          const stableOwned = stableListener && (
            Number(stableListener.pid) === Number(pid) ||
            (Number(stableListener.pid) > 0 && processMatches(stableListener.pid, "proxy")) ||
            (!Number(stableListener.pid) && stableChildVerified)
          );
          if (stableOwned && await httpsResponds(port, hostname)) return stableListener;'''
    if old_stable in text:
        text = text.replace(old_stable, new_stable, 1)
    elif new_stable not in text:
        raise RuntimeError("Unsupported ajalgohomes.js: stable proxy ownership check changed; no runtime file was modified.")

    # Give detached Linux proxy stdout/stderr their own files. Backend logs stay
    old_sig = 'function launchDetached(command, args, options, logPath, processLabel) {'
    new_sig = 'function launchDetached(command, args, options, logPath, processLabel, stderrLogPath = logPath) {'
    if old_sig in text:
        text = text.replace(old_sig, new_sig, 1)
        old_fd = '''  const fd = fs.openSync(logPath, "a");
  try {
    fs.writeSync(fd, `\\n[${new Date().toISOString()}] [${processLabel}] PROCESS OUTPUT BEGIN\\n`);'''
        new_fd = '''  const fd = fs.openSync(logPath, "a");
  const errFd = stderrLogPath === logPath ? fd : fs.openSync(stderrLogPath, "a");
  try {
    fs.writeSync(fd, `\\n[${new Date().toISOString()}] [${processLabel}] PROCESS OUTPUT BEGIN\\n`);
    if (errFd !== fd) fs.writeSync(errFd, `\\n[${new Date().toISOString()}] [${processLabel}] PROCESS ERRORS BEGIN\\n`);'''
        if old_fd not in text: raise SystemExit('launchDetached fd anchor not found')
        text=text.replace(old_fd,new_fd,1)
        text=text.replace('stdio: ["ignore", fd, fd], shell: !!options.shell','stdio: ["ignore", fd, errFd], shell: !!options.shell',1)
        text=text.replace('''  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}
async function launchWindowsHiddenProxy''','''  } finally {
    try { fs.closeSync(fd); } catch {}
    if (errFd !== fd) { try { fs.closeSync(errFd); } catch {} }
  }
}
async function launchWindowsHiddenProxy''',1)
    elif new_sig not in text:
        raise SystemExit('launchDetached signature anchor not found')

    old_launch = '''async function launchProxyProcess(command, args, options, logPath, processLabel) {
  if (IS_WIN) return launchWindowsHiddenProxy(command, args, options, processLabel);
  return launchDetached(command, args, options, logPath, processLabel);
}'''
    new_launch = '''async function launchProxyProcess(command, args, options, logPath, processLabel, stderrLogPath = logPath) {
  if (IS_WIN) return launchWindowsHiddenProxy(command, args, options, processLabel);
  return launchDetached(command, args, options, logPath, processLabel, stderrLogPath);
}'''
    if old_launch in text:
        text=text.replace(old_launch,new_launch,1)
    elif new_launch not in text:
        raise SystemExit('launchProxyProcess anchor not found')

    proxy_call = re.compile(r"(proxyStartedPid\s*=\s*await\s+launchProxyProcess\(.*?)(?:BACKEND_LOG|proxyStdoutLog)\s*,\s*['\"]HTTPS PROXY['\"](\s*(?:,\s*proxyStderrLog)?\s*\);)", re.S)
    def add_proxy_logs(match):
        prefix = match.group(1)
        if "proxyStdoutLog" in prefix:
            return match.group(0)
        return ('const proxyLogPrefix = path.join(LOG_DIR, `proxy-${Date.now()}-${process.pid}`);\n'
                '    const proxyStdoutLog = `${proxyLogPrefix}-stdout.log`;\n'
                '    const proxyStderrLog = `${proxyLogPrefix}-stderr.log`;\n' +
                prefix + 'proxyStdoutLog,\n      "HTTPS PROXY",\n      proxyStderrLog' + match.group(2))
    text, count = proxy_call.subn(add_proxy_logs, text, count=1)
    if count != 1:
        raise RuntimeError("Unsupported ajalgohomes.js: could not locate the independent proxy launch call for separate Linux logs.")

    launcher_path.write_text(text, encoding="utf-8")
    try:
        launcher_path.chmod(0o755)
    except OSError:
        pass





def _patch_linux_launcher_supervisor_pid_null_safety(launcher_path: Path) -> None:
    """Guard nullable listener and supervisor records before reading their PIDs."""
    if not sys.platform.startswith("linux"):
        return
    launcher_path = Path(launcher_path)
    text = launcher_path.read_text(encoding="utf-8-sig")
    text = re.sub(
        r"(?mi)^[ \t]*(?://|/\*|\*)[^\n]*(?:windows|win32|powershell|taskkill)[^\n]*\n",
        "",
        text,
    )

    nullable_roots = (
        "previousManagedBackend", "finalManagedBackend", "finalBackendListener",
        "managed", "reused", "backendListener", "proxyListener",
        "remainingListener", "listener",
    )
    for root in nullable_roots:
        # Guard the record itself and its nested supervisor/listener record.
        text = re.sub(
            rf"(?<![?.])\b{re.escape(root)}\.(supervisor|listener)\.(pid)\b",
            rf"{root}?.\1?.\2",
            text,
        )
        text = re.sub(
            rf"(?<![?.])\b{re.escape(root)}\.(supervisor|listener)\?\.(pid)\b",
            rf"{root}?.\1?.\2",
            text,
        )
        text = re.sub(
            rf"(?<![?.])\b{re.escape(root)}\.(pid)\b",
            root + "?.pid",
            text,
        )

    unsafe = re.findall(
        r"(?<![?.])\b(?:previousManagedBackend|finalManagedBackend|finalBackendListener|"
        r"managed|reused|backendListener|proxyListener|remainingListener|listener)"
        r"\.(?:supervisor|listener)?\.?pid\b",
        text,
    )
    if unsafe:
        raise RuntimeError("Linux launcher validation failed: nullable process PID reads remain unguarded.")
    if "async function startMode(" not in text or "--internal-backend-supervisor" not in text:
        raise RuntimeError("Linux launcher does not expose the supported production supervisor entry point.")

    launcher_path.write_text(text, encoding="utf-8", newline="")
    try:
        launcher_path.chmod(0o755)
    except OSError:
        pass


def _configure_linux_launcher_runtime(launcher_path: Path) -> None:
    """Configure the Linux production launcher when required."""
    if not sys.platform.startswith("linux"):
        return
    if "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1" in launcher_path.read_text(encoding="utf-8"):
        return
    _configure_linux_launcher_runtime_compatibility(launcher_path)
    text = launcher_path.read_text(encoding="utf-8")
    helpers = r'''// AJ_LINUX_PROC_SOCKET_OWNER_V1
function linuxTcpListenerSnapshot(port) {
  const wantedPort = Number(port).toString(16).toUpperCase().padStart(4, "0");
  const inodes = new Set();
  const rows = [];
  for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let content = "";
    try { content = fs.readFileSync(table, "utf8"); } catch { continue; }
    for (const line of content.split(/\r?\n/).slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 10) continue;
      const local = fields[1] || "";
      const state = String(fields[3] || "").toUpperCase();
      const inode = String(fields[9] || "");
      const localPort = local.slice(local.lastIndexOf(":") + 1).toUpperCase();
      if (state !== "0A" || localPort !== wantedPort || !/^\d+$/.test(inode) || Number(inode) < 1) continue;
      inodes.add(inode);
      rows.push({ table, localAddressHex: local, inode });
    }
  }
  const owners = new Map();
  if (inodes.size) {
    let procEntries = [];
    try { procEntries = fs.readdirSync("/proc", { withFileTypes: true }); } catch {}
    for (const entry of procEntries) {
      if (!entry.isDirectory() || !/^\d+$/.test(entry.name) || Number(entry.name) < 1) continue;
      const pid = Number(entry.name);
      let fds = [];
      try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch { continue; }
      for (const fd of fds) {
        let target = "";
        try { target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { continue; }
        const match = target.match(/^socket:\[(\d+)\]$/);
        if (match && inodes.has(match[1])) {
          if (!owners.has(pid)) owners.set(pid, new Set());
          owners.get(pid).add(match[1]);
        }
      }
    }
  }
  return { inodes: [...inodes], rows,
    owners: [...owners.entries()].map(([pid, socketInodes]) => ({ pid, socketInodes: [...socketInodes] })) };
}
function linuxSsListenerSnapshot(port) {
  let output = "";
  try { output = execFileSync("ss", ["-H", "-ltnp", `sport = :${Number(port)}`], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000
  }); } catch (error) { output = String(error.stdout || "") + String(error.stderr || ""); }
  const pids = new Set();
  for (const match of output.matchAll(/pid=(\d+)/g)) {
    const pid = Number(match[1]); if (Number.isInteger(pid) && pid > 1) pids.add(pid);
  }
  return { output, pids: [...pids] };
}
function verifyProxyRouteConfigured() {
  const data = readProxyRoutes();
  if (data.error) throw new Error(`Proxy route table could not be read: ${data.file}: ${data.error.message}`);
  let originHost = "ajtrade.in";
  try { originHost = new URL(envValue(["AJ_PUBLIC_ORIGIN"], "https://ajtrade.in").split(",")[0].trim()).hostname; } catch {}
  const hostname = String(envValue(["AJ_PUBLIC_HOST"], originHost)).toLowerCase().replace(/\.$/, "");
  const route = data.routes?.[hostname];
  if (!route || typeof route !== "object") throw new Error(`No proxy upstream route is configured for selected hostname ${hostname} in ${data.file}.`);
  const targetHost = String(route.targetHost || "127.0.0.1").trim();
  const targetPort = Number(route.targetPort);
  if (!targetHost || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    throw new Error(`Proxy route for ${hostname} has an invalid upstream target (${targetHost}:${route.targetPort}).`);
  }
  const configuredBackend = Number(envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], String(targetPort)));
  if (Number.isInteger(configuredBackend) && configuredBackend > 0 && targetPort !== configuredBackend) {
    throw new Error(`Proxy route for ${hostname} points to ${targetHost}:${targetPort}, but this deployment's backend is configured for TCP ${configuredBackend}.`);
  }
  return { hostname, targetHost, targetPort, routeFile: data.file };
}
function exactLaunchedProxyInfo(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n < 2) return null;
  try { process.kill(n, 0); } catch { return null; }
  const info = processInfo(n);
  if (!info) return null;
  const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\/g, "/").toLowerCase();
  const command = String(info.commandLine || "").replace(/\\/g, "/").toLowerCase();
  const cwd = String(info.cwd || "");
  const allowedExecutables = [process.env.AJ_HTTPS_PROXY_NODE, process.execPath,
    "/usr/local/lib/aj-algohomes-runtime/https-proxy-node"].filter(Boolean).map(value => {
      try { return fs.realpathSync(value); } catch { return value; }
    });
  let actualExe = String(info.executablePath || "");
  try { actualExe = fs.realpathSync(actualExe); } catch {}
  const exeMatches = !!actualExe && allowedExecutables.some(value =>
    path.resolve(actualExe).toLowerCase() === path.resolve(value).toLowerCase());
  const args = Array.isArray(info.args) ? info.args : [];
  const hasScript = args.slice(1).some(arg => {
    try { return path.resolve(String(arg)).toLowerCase() === expectedScript; } catch { return false; }
  });
  if (!exeMatches || path.resolve(cwd).toLowerCase() !== path.resolve(ROOT).toLowerCase() || !hasScript) return null;
  return info;
}
function linuxListenerDiagnostics(port, pid) {
  const ss = linuxSsListenerSnapshot(port), proc = linuxTcpListenerSnapshot(port);
  const child = Number(pid) > 1 ? processInfo(pid) : null;
  let alive = false; try { if (Number(pid) > 1) { process.kill(Number(pid), 0); alive = true; } } catch {}
  return [`ss output: ${ss.output.trim() || "(no output)"}`,
    `ss listener PID(s): ${ss.pids.length ? ss.pids.join(",") : "(not exposed)"}`,
    `socket inode(s): ${proc.inodes.length ? proc.inodes.join(",") : "(not found)"}`,
    `proc owner PID(s): ${proc.owners.length ? proc.owners.map(x => x.pid).join(",") : "(not established)"}`,
    `launched child PID: ${pid}`, `child alive: ${alive}`,
    `child executable: ${child?.executablePath || "(unavailable)"}`,
    `child command line: ${child?.commandLine || "(unavailable)"}`,
    `child working directory: ${child?.cwd || "(unavailable)"}`,
    `listener belongs to launched child: ${proc.owners.length === 1 && Number(proc.owners[0].pid) === Number(pid)}`].join("\n");
}
async function terminateExactLaunchedProxy(pid) {
  if (!exactLaunchedProxyInfo(pid)) return false;
  try { process.kill(Number(pid), "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    if (!exactLaunchedProxyInfo(pid)) return true;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (exactLaunchedProxyInfo(pid)) {
    try { process.kill(Number(pid), "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  return true;
}
'''
    if "function linuxTcpListenerSnapshot(port)" in text and "AJ_LINUX_PROC_SOCKET_OWNER_V1" not in text:
        text = text.replace("function linuxTcpListenerSnapshot(port)", "// AJ_LINUX_PROC_SOCKET_OWNER_V1\nfunction linuxTcpListenerSnapshot(port)", 1)
    if "function linuxTcpListenerSnapshot(port)" not in text:
        anchor = "function getListener(port) {"
        if anchor not in text:
            raise RuntimeError("Linux runtime validation: getListener(port) anchor missing in support launcher.")
        text = text.replace(anchor, helpers + "\n" + anchor, 1)

    # Refresh route/TLS readiness helpers even when the canonical support ZIP
    # already contains an earlier Linux runtime compatibility marker. This prevents marker-based
    # idempotency from leaving an older PID-only helper body in place.
    verify_route_js = '''function verifyProxyRouteConfigured() {
  const data = readProxyRoutes();
  if (data.error) throw new Error(`Proxy route table could not be read: ${data.file}: ${data.error.message}`);
  let originHost = "ajtrade.in";
  try { originHost = new URL(envValue(["AJ_PUBLIC_ORIGIN"], "https://ajtrade.in").split(",")[0].trim()).hostname; } catch {}
  const hostname = String(envValue(["AJ_PUBLIC_HOST"], originHost)).toLowerCase().replace(/\\.$/, "");
  const route = data.routes?.[hostname];
  if (!route || typeof route !== "object") throw new Error(`No proxy upstream route is configured for selected hostname ${hostname} in ${data.file}.`);
  const targetHost = String(route.targetHost || "127.0.0.1").trim();
  const targetPort = Number(route.targetPort);
  if (!targetHost || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) throw new Error(`Proxy route for ${hostname} has an invalid upstream target (${targetHost}:${route.targetPort}).`);
  const configuredBackend = Number(envValue(["AJ_BACKEND_PORT", "BACKEND_PORT", "PORT"], String(targetPort)));
  if (Number.isInteger(configuredBackend) && configuredBackend > 0 && targetPort !== configuredBackend) throw new Error(`Proxy route for ${hostname} points to ${targetHost}:${targetPort}, but this deployment's backend is configured for TCP ${configuredBackend}.`);
  const tlsCert = String(route.tlsCert || "").trim(), tlsKey = String(route.tlsKey || "").trim();
  if (!tlsCert || !tlsKey) throw new Error(`Proxy route for ${hostname} is missing its TLS certificate or key path.`);
  const tlsCertPath = path.isAbsolute(tlsCert) ? path.resolve(tlsCert) : path.resolve(ROOT, tlsCert);
  const tlsKeyPath = path.isAbsolute(tlsKey) ? path.resolve(tlsKey) : path.resolve(ROOT, tlsKey);
  if (!fs.existsSync(tlsCertPath) || !fs.existsSync(tlsKeyPath)) throw new Error(`Proxy route for ${hostname} references a missing TLS certificate/key (${tlsCertPath}; ${tlsKeyPath}).`);
  return { hostname, targetHost, targetPort, routeFile: data.file, tlsCertPath, tlsKeyPath };
}'''
    verify_re = re.compile(r'function verifyProxyRouteConfigured\(\) \{.*?\n\}', re.S)
    text, verify_count = verify_re.subn(lambda _match: verify_route_js, text, count=1)
    if verify_count != 1:
        raise RuntimeError("Linux runtime validation: verifyProxyRouteConfigured() anchor missing or ambiguous.")
    tls_ready_js = '''async function httpsCertificateResponds(port, hostname) {
  const route = verifyProxyRouteConfigured();
  const selectedHostname = String(hostname || route.hostname).trim().toLowerCase().replace(/\\.$/, "");
  if (selectedHostname !== route.hostname) throw new Error(`TLS readiness hostname ${selectedHostname} does not match configured proxy route ${route.hostname}.`);
  const caSlug = route.hostname.toLowerCase().replace(/[^a-z0-9.-]/g, "-").replace(/^\\.+|\\.+$/g, "") || "aj-host";
  const caCandidates = [
    path.join(ROOT, "server", ".runtime-cert", "tls", `${caSlug}-local-root-ca.pem`),
    path.join(path.dirname(route.tlsCertPath), `${caSlug}-local-root-ca.pem`)
  ];
  let deploymentRootCa;
  for (const caPath of [...new Set(caCandidates)]) {
    try {
      if (fs.existsSync(caPath)) { deploymentRootCa = fs.readFileSync(caPath); break; }
    } catch (error) {
      throw new Error(`Could not read the deployment root CA ${caPath}: ${error.message}`);
    }
  }
  if (!deploymentRootCa) throw new Error(`The deployment root CA was not found. Checked: ${caCandidates.join("; ")}`);
  const tls = require("node:tls");
  return await new Promise(resolve => {
    const request = https.request({ hostname: "127.0.0.1", port, path: "/", method: "GET", timeout: 3000,
      rejectUnauthorized: true, ...(deploymentRootCa ? { ca: deploymentRootCa } : {}),
      servername: selectedHostname,
      checkServerIdentity: (_host, certificate) => tls.checkServerIdentity(selectedHostname, certificate),
      headers: { host: selectedHostname, connection: "close" }
    }, response => { response.resume(); resolve(true); });
    request.on("timeout", () => request.destroy(new Error("HTTPS certificate readiness timeout")));
    request.on("error", error => { try { appendLog(`[HTTPS CERTIFICATE CHECK] ${error.message}`); } catch {} resolve(false); });
    request.end();
  });
}'''
    tls_ready_re = re.compile(r'async function httpsCertificateResponds\(port, hostname\) \{.*?\n\}', re.S)
    if tls_ready_re.search(text):
        text = tls_ready_re.sub(lambda _match: tls_ready_js, text, count=1)
    else:
        anchor_tls = "function exactLaunchedProxyInfo(pid) {"
        if anchor_tls not in text:
            raise RuntimeError("Linux runtime validation: exactLaunchedProxyInfo() anchor missing for TLS readiness helper.")
        text = text.replace(anchor_tls, tls_ready_js + "\n" + anchor_tls, 1)

    get_re = re.compile(r'function getListener\(port\) \{.*?\n\}', re.S)
    new_get = '''function getListener(port) {
  try {
    if (IS_WIN) {
      const listener = getWindowsListeners(port)[0];
      if (!listener) return null;
      let info = null;
      try { info = processInfo(listener.pid); } catch {}
      return { ...(info || {}), ...listener };
    }
    const ss = linuxSsListenerSnapshot(port), proc = linuxTcpListenerSnapshot(port);
    const ownerPids = [...new Set([...ss.pids, ...proc.owners.map(owner => Number(owner.pid))])].filter(pid => Number.isInteger(pid) && pid > 1);
    if (ownerPids.length > 1) return { pid: 0, ownerPids, socketInodes: proc.inodes, ambiguous: true, name: "ambiguous", commandLine: "", cwd: "", ssOutput: ss.output };
    if (ownerPids.length === 1) return { ...(processInfo(ownerPids[0]) || {}), pid: ownerPids[0], ownerPids, socketInodes: proc.inodes, ssOutput: ss.output };
    if (proc.inodes.length || ss.output.trim()) return { pid: 0, ownerPids: [], socketInodes: proc.inodes, ambiguous: false, name: "unknown", commandLine: "", cwd: "", ssOutput: ss.output };
    return null;
  } catch { return null; }
}'''
    text, count = get_re.subn(new_get, text, count=1)
    if count != 1:
        raise RuntimeError("Linux runtime validation: getListener implementation changed; refusing source modification.")

    bindings_re = re.compile(r'function getListenerBindings\(port\) \{.*?\n\}', re.S)
    bindings_js = r'''function getListenerBindings(port) {
  try {
    if (IS_WIN) return getWindowsListeners(port);
    const ss = linuxSsListenerSnapshot(port), proc = linuxTcpListenerSnapshot(port);
    const owners = [...new Set([...ss.pids, ...proc.owners.map(owner => Number(owner.pid))])].filter(pid => Number.isInteger(pid) && pid > 1);
    const rows = ss.output.split(/\r?\n/).filter(Boolean).map(line => {
      const fields = line.trim().split(/\s+/), endpoint = fields[3] || "";
      const splitAt = endpoint.lastIndexOf(":");
      return { address: splitAt >= 0 ? endpoint.slice(0, splitAt).replace(/^\[|\]$/g, "") : endpoint };
    });
    const result = rows.length ? rows : proc.rows.map(row => ({ address: row.localAddressHex, socketInodes: [row.inode] }));
    return result.map(item => ({ ...item, pid: owners.length === 1 ? owners[0] : null,
      ownerPids: owners, socketInodes: proc.inodes, ambiguous: owners.length > 1 }));
  } catch { return []; }
}'''
    text, count = bindings_re.subn(lambda _match: bindings_js, text, count=1)
    if count != 1:
        raise RuntimeError("Linux runtime validation: getListenerBindings implementation changed; refusing source modification.")

    old_info = '''    const cmd = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean).join(" ");
    const cwd = fs.readlinkSync(path.join(base, "cwd"));
    return { pid: Number(pid), name: path.basename(fs.readlinkSync(path.join(base, "exe"))), commandLine: cmd, cwd };'''
    new_info = '''    const args = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean);
    const cmd = args.join(" ");
    const cwd = fs.readlinkSync(path.join(base, "cwd"));
    const executablePath = fs.readlinkSync(path.join(base, "exe"));
    return { pid: Number(pid), name: path.basename(executablePath), executablePath, args, commandLine: cmd, cwd };'''
    old_info_with_exe = '''    const cmd = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean).join(" ");
    const cwd = fs.readlinkSync(path.join(base, "cwd"));
    const executablePath = fs.readlinkSync(path.join(base, "exe"));
    return { pid: Number(pid), name: path.basename(executablePath), executablePath, commandLine: cmd, cwd };'''
    if old_info in text:
        text = text.replace(old_info, new_info, 1)
    elif old_info_with_exe in text:
        text = text.replace(old_info_with_exe, new_info, 1)
    elif new_info not in text:
        # Current AJ production source already reads /proc/<pid>/stat and
        # returns parentPid. The privileged Linux transform below replaces this
        # complete Linux branch with the richer args/executable/startTime shape.
        current_source_shape = (
            "function processInfo(pid)" in text
            and 'const stat = fs.readFileSync(path.join(base, "stat"), "utf8");' in text
            and 'const parentPid = Number(statFields[1] || 0);' in text
        )
        if not current_source_shape:
            raise RuntimeError("Linux runtime validation: processInfo executable-path anchor changed; unsupported source shape.")

    proxy_match_re = re.compile(r'  if \(expected === "proxy"\) \{.*?\n  \}', re.S)
    proxy_match_js = r'''  if (expected === "proxy") {
    const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\/g, "/").toLowerCase();
    const normalizedCommand = cmd.replace(/\\/g, "/").toLowerCase();
    const exactScriptPath = normalizedCommand.includes(expectedScript);
    const exactWorkingDirectory = !!cwd && path.resolve(cwd).toLowerCase() === path.resolve(ROOT).toLowerCase();
    if (!IS_WIN) {
      const executable = path.basename(String(info.executablePath || info.name || "")).toLowerCase();
      if (!/^(?:node|https-proxy-node)$/.test(executable)) return false;
    }
    return exactScriptPath || (exactWorkingDirectory && /(?:^|[\s"])\.?\/?proxy-server\.js(?:[\s"]|$)/i.test(cmd));
  }'''
    text, count = proxy_match_re.subn(lambda _match: proxy_match_js, text, count=1)
    if count != 1:
        raise RuntimeError("Linux runtime validation: processMatches(proxy) identity anchor missing or ambiguous.")

    wait_re = re.compile(r'async function waitForProxy\(port, pid, timeout = 30000\) \{.*?\n\}', re.S)
    wait_js = '''async function waitForProxy(port, pid, timeout = 30000, hostname = verifyProxyRouteConfigured().hostname) {
  // Preserve the original Windows PID/PowerShell listener lifecycle verbatim.
  // The /proc inode and exact executable/cwd verification below is Linux-only.
  if (IS_WIN) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const listener = getListener(port);
      if (listener) {
        if (Number(listener.pid) === Number(pid) || processMatches(listener.pid, "proxy")) {
          if (await httpsResponds(port, hostname)) {
            await new Promise(resolve => setTimeout(resolve, 1500));
            const stableListener = getListener(port);
            if (stableListener && (Number(stableListener.pid) === Number(pid) || processMatches(stableListener.pid, "proxy")) && await httpsResponds(port, hostname)) return stableListener;
          }
        } else {
          throw new Error(`TCP ${port} became occupied by PID ${listener.pid}, which is not this project's proxy.`);
        }
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error(`Proxy PID ${pid} did not remain alive, own TCP ${port}, and complete stable HTTPS checks within ${timeout / 1000} seconds. Inspect the newest proxy-*-stdout.log and proxy-*-stderr.log under .logs.`);
  }
  const launchedPid = Number(pid);
  if (!Number.isInteger(launchedPid) || launchedPid < 2) throw new Error(`Invalid launched proxy child PID ${pid}; refusing to verify or stop any process.`);
  const deadline = Date.now() + timeout;
  try {
    while (Date.now() < deadline) {
      const launchedInfo = exactLaunchedProxyInfo(launchedPid);
      if (!launchedInfo) throw new Error(`Launched proxy child PID ${launchedPid} exited or failed executable/command-line/working-directory identity verification.\n${linuxListenerDiagnostics(port, launchedPid)}`);
      const listener = getListener(port);
      if (listener) {
        const owners = Array.isArray(listener.ownerPids) ? listener.ownerPids.map(Number) : [];
        const soleOwnerIsChild = Number(listener.pid) === launchedPid && (!owners.length || owners.length === 1 && owners[0] === launchedPid) && !listener.ambiguous;
        if (!soleOwnerIsChild) throw new Error(`TCP ${port} is listening, but its socket owner is not the exact launched proxy child PID ${launchedPid}. PID 0/unknown and multiple owners are never accepted.\\n${linuxListenerDiagnostics(port, launchedPid)}`);
        if (await httpsCertificateResponds(port, hostname)) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          const stableInfo = exactLaunchedProxyInfo(launchedPid), stable = getListener(port);
          const stableOwners = Array.isArray(stable?.ownerPids) ? stable.ownerPids.map(Number) : [];
          if (stableInfo && Number(stable?.pid) === launchedPid && (!stableOwners.length || stableOwners.length === 1 && stableOwners[0] === launchedPid) && !stable?.ambiguous && await httpsCertificateResponds(port, hostname)) {
            const route = verifyProxyRouteConfigured();
            say(`[PASS] Proxy route configured: https://${route.hostname} -> ${route.targetHost}:${route.targetPort}`);
            return stable;
          }
        }
      }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    throw new Error(`Proxy child PID ${launchedPid} did not acquire and stably own TCP ${port} within ${timeout / 1000} seconds.\\n${linuxListenerDiagnostics(port, launchedPid)}`);
  } catch (error) {
    try { await terminateExactLaunchedProxy(launchedPid); } catch (cleanupError) { appendLog(`[PROXY CLEANUP WARNING] ${cleanupError.message}`); }
    throw error;
  }
}'''
    text, count = wait_re.subn(wait_js, text, count=1)
    if count != 1:
        raise RuntimeError("Linux runtime validation: waitForProxy() anchor missing or ambiguous in actual support ZIP launcher.")
    if "hostname = verifyProxyRouteConfigured().hostname" not in text:
        raise RuntimeError("Linux runtime validation: proxy readiness does not derive the selected hostname from proxy-routes.json.")
    if text.count("httpsCertificateResponds(port, hostname)") < 2:
        raise RuntimeError("Linux runtime validation: HTTPS readiness does not use the selected hostname for both initial and stable probes.")
    if '`${caSlug}-local-root-ca.pem`' not in text or 'route.hostname.toLowerCase().replace(/[^a-z0-9.-]/g, "-")' not in text:
        raise RuntimeError("Linux runtime validation: hostname-specific deployment CA path is not derived from the selected proxy route.")

    # Dedicated direct-443 startup must not be recorded as a shared proxy.
    # Shared bookkeeping is retained only for the explicitly selected shared-proxy mode.
    old_adopt = '''      if (proxyListener.pid && processMatches(proxyListener.pid, "proxy")) {
        writeSharedProxyProcess(proxyListener.pid, httpsPort, "adopted-by-production-start");
        say(`[INFO] Verified shared proxy process tree recorded under ${SHARED_PROXY_PROCESS}.`);
      }'''
    new_adopt = '''      if (proxyListener.pid && processMatches(proxyListener.pid, "proxy")) {
        if (options["shared-proxy"]) {
          writeSharedProxyProcess(proxyListener.pid, httpsPort, "adopted-by-production-start");
          say(`[INFO] Explicitly selected shared proxy process tree recorded under ${SHARED_PROXY_PROCESS}.`);
        } else {
          say("[INFO] Reusing only this installation's already-running dedicated HTTPS proxy.");
        }
      }'''
    if old_adopt in text:
        text = text.replace(old_adopt, new_adopt, 1)
    elif new_adopt not in text:
        raise RuntimeError("Linux runtime validation: production-start proxy adoption branch changed; refusing implicit shared-proxy bookkeeping.")

    old_start_receipt = '''      await waitForProxy(httpsPort, proxyStartedPid);
      writeSharedProxyProcess(proxyStartedPid, httpsPort, "started-by-production-start");
      // Console output disabled; proxy readiness verification remains active.'''
    new_start_receipt = '''      await waitForProxy(httpsPort, proxyStartedPid, 30000, parsed.hostname);
      if (options["shared-proxy"]) writeSharedProxyProcess(proxyStartedPid, httpsPort, "started-by-production-start");
      // Dedicated proxy ownership remains with this installation; no shared-proxy receipt is written.'''
    if old_start_receipt in text:
        text = text.replace(old_start_receipt, new_start_receipt, 1)
    elif new_start_receipt not in text:
        raise RuntimeError("Linux runtime validation: production-start dedicated proxy receipt anchor changed.")

    # A recorded process receipt alone is insufficient when a different/unknown
    # listener currently owns the port.
    old_stop = '''  if (!rootPid && listener?.pid && processMatches(listener.pid, "proxy")) {
    rootPid = Number(listener.pid);
    source = "verified TCP listener process";
  }

  say("==============================================");'''
    new_stop = '''  if (!rootPid && Number(listener?.pid) > 1 && processMatches(listener.pid, "proxy")) {
    rootPid = Number(listener.pid);
    source = "verified TCP listener process";
  }
  if (listener && (Number(listener.pid) < 2 || Number(listener.pid) !== rootPid)) {
    throw new Error(`TCP ${httpsPort} has an unknown, ambiguous, or different listener owner (PID ${listener.pid || 0}; owners ${(listener.ownerPids || []).join(",") || "unknown"}). Refusing to stop any process.`);
  }

  say("==============================================");'''
    if old_stop in text:
        text = text.replace(old_stop, new_stop, 1)
    elif new_stop not in text:
        raise RuntimeError("Linux runtime validation: stopProxy safety anchor changed.")

    # Remove older launcher version's unsafe fallback which treated a PID-less ss row as proof that
    # the launched child owned the socket, or adopted a receipt unrelated to it.
    text = text.replace(
        'const verifiedExistingProxy = (Number(proxyListener.pid) > 0 && processMatches(proxyListener.pid, "proxy")) ||\n      (Number(priorProxyReceipt.proxyPid) > 0 && processMatches(priorProxyReceipt.proxyPid, "proxy"));',
        'const verifiedExistingProxy = Number(proxyListener.pid) > 1 && (!Array.isArray(proxyListener.ownerPids) || proxyListener.ownerPids.length === 1 && Number(proxyListener.ownerPids[0]) === Number(proxyListener.pid)) && processMatches(proxyListener.pid, "proxy");'
    )
    if '(!Number(listener.pid) && launchedChildVerified)' in text:
        raise RuntimeError("Linux runtime validation: older launcher version PID-less listener acceptance remains in waitForProxy().")

    launcher_path.write_text(text, encoding="utf-8", newline="")
    try:
        launcher_path.chmod(0o755)
    except OSError:
        pass



def _configure_linux_privileged_proc_inspection(launcher_path: Path) -> None:
    """Linux runtime validation: inspect Linux file-capability processes and TCP socket owners as root."""
    if not sys.platform.startswith("linux"):
        return
    text = launcher_path.read_text(encoding="utf-8")
    marker = "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1"
    helper_js = '// AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1\nconst AJ_LINUX_PROC_INSPECTOR_PY = String.raw`import os, sys, json, subprocess\nport = int(sys.argv[1]); wanted_pid = int(sys.argv[2])\nresult = {"port": port, "pid": wanted_pid, "ssOutput": "", "rows": [], "inodes": [], "owners": [], "child": None, "error": None}\ndef read_process(pid):\n    base = "/proc/%d" % pid\n    try:\n        raw = open(base + "/stat", "r", encoding="utf-8", errors="replace").read()\n        end = raw.rfind(")")\n        fields = raw[end + 2:].split()\n        state = fields[0] if fields else "?"\n        parent_pid = int(fields[1]) if len(fields) > 1 and fields[1].isdigit() else 0\n        starttime = fields[19] if len(fields) > 19 else None\n        if state in ("Z", "X"):\n            return {"pid": pid, "parentPid": parent_pid, "alive": False, "state": state, "startTime": starttime}\n        def link(name):\n            try: return os.readlink(base + "/" + name)\n            except OSError: return ""\n        try:\n            raw_args = open(base + "/cmdline", "rb").read()\n            args = [x.decode("utf-8", "replace") for x in raw_args.split(bytes([0])) if x]\n        except OSError:\n            args = []\n        exe = link("exe")\n        cwd = link("cwd")\n        return {"pid": pid, "parentPid": parent_pid, "alive": True, "state": state, "startTime": starttime,\n                "executablePath": exe, "name": os.path.basename(exe),\n                "commandLine": " ".join(args), "args": args, "cwd": cwd}\n    except (OSError, ValueError, IndexError):\n        return None\nif wanted_pid > 1:\n    result["child"] = read_process(wanted_pid)\nif port > 0:\n    inodes = set()\n    for table in ("/proc/net/tcp", "/proc/net/tcp6"):\n        try:\n            with open(table, "r", encoding="ascii", errors="replace") as stream:\n                next(stream, None)\n                for line in stream:\n                    fields = line.split()\n                    if len(fields) < 10: continue\n                    local = fields[1]\n                    state = fields[3].upper()\n                    inode = fields[9]\n                    try: local_port = int(local.rsplit(":", 1)[1], 16)\n                    except (ValueError, IndexError): continue\n                    if state != "0A" or local_port != port or not inode.isdigit() or int(inode) < 1: continue\n                    inodes.add(inode)\n                    result["rows"].append({"table": table, "localAddressHex": local, "inode": inode})\n        except OSError:\n            continue\n    result["inodes"] = sorted(inodes)\n    owners = {}\n    if inodes:\n        try: entries = list(os.scandir("/proc"))\n        except OSError: entries = []\n        for entry in entries:\n            if not entry.name.isdigit() or int(entry.name) < 1: continue\n            pid = int(entry.name)\n            fd_dir = "/proc/%d/fd" % pid\n            try: fds = list(os.scandir(fd_dir))\n            except OSError: continue\n            for fd in fds:\n                try: target = os.readlink(fd.path)\n                except OSError: continue\n                if target.startswith("socket:[") and target.endswith("]"):\n                    inode = target[8:-1]\n                    if inode in inodes:\n                        owners.setdefault(pid, set()).add(inode)\n        result["owners"] = [{"pid": pid, "socketInodes": sorted(values)} for pid, values in sorted(owners.items())]\n    try:\n        ss = subprocess.run(["ss", "-H", "-ltnp", "sport = :" + str(port)],\n                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,\n                            text=True, timeout=4, check=False)\n        result["ssOutput"] = ss.stdout\n    except (OSError, subprocess.SubprocessError) as exc:\n        result["ssOutput"] = "ss unavailable: " + str(exc)\nprint(json.dumps(result, separators=(",", ":")))\n`;\nlet AJ_LINUX_PROC_INSPECT_LAST_ERROR = "";\nlet AJ_LINUX_PROC_PRIVILEGE_READY = false;\nconst AJ_LINUX_PROXY_START_TIMES = new Map();\nconst AJ_LAUNCHED_PROXY_CHILDREN = new Map();\nfunction linuxPrivilegedSnapshot(port = 0, pid = 0) {\n  if (IS_WIN) return null;\n  const command = typeof process.getuid === "function" && process.getuid() === 0\n    ? ["python3", "-c", AJ_LINUX_PROC_INSPECTOR_PY, String(Number(port) || 0), String(Number(pid) || 0)]\n    : ["sudo", "-n", "python3", "-c", AJ_LINUX_PROC_INSPECTOR_PY, String(Number(port) || 0), String(Number(pid) || 0)];\n  try {\n    const raw = execFileSync(command[0], command.slice(1), {\n      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000\n    });\n    const data = JSON.parse(raw);\n    if (!data || typeof data !== "object") throw new Error("privileged proc inspector returned invalid JSON");\n    AJ_LINUX_PROC_INSPECT_LAST_ERROR = "";\n    return data;\n  } catch (error) {\n    AJ_LINUX_PROC_INSPECT_LAST_ERROR = String(error.stderr || error.message || error).trim();\n    return null;\n  }\n}\nfunction ensureLinuxProcInspectionPrivilege() {\n  if (IS_WIN || (typeof process.getuid === "function" && process.getuid() === 0)) return true;\n  if (AJ_LINUX_PROC_PRIVILEGE_READY) return true;\n  const result = spawnSync("sudo", ["-v"], { stdio: "inherit", windowsHide: true });\n  if (result.error || result.status !== 0) {\n    throw new Error("Linux proxy ownership verification requires authenticated sudo access to inspect file-capability process metadata in /proc. The proxy was not launched.");\n  }\n  const probe = linuxPrivilegedSnapshot(0, process.pid);\n  if (!probe || !probe.child || Number(probe.child.pid) !== Number(process.pid)) {\n    throw new Error("Authenticated sudo is available, but privileged /proc inspection could not be verified. The proxy was not launched. " + AJ_LINUX_PROC_INSPECT_LAST_ERROR);\n  }\n  AJ_LINUX_PROC_PRIVILEGE_READY = true;\n  return true;\n}\n\n'
    if marker not in text:
        anchor = "function linuxTcpListenerSnapshot(port) {"
        if anchor not in text:
            raise RuntimeError("Linux runtime validation: Linux procfs socket scanner anchor missing; launcher was not modified.")
        text = text.replace(anchor, helper_js + chr(10) + anchor, 1)

    old_inspector_stat = '        state = fields[0] if fields else "?"\n        starttime = fields[19] if len(fields) > 19 else None\n        if state in ("Z", "X"):\n            return {"pid": pid, "alive": False, "state": state, "startTime": starttime}'
    new_inspector_stat = '        state = fields[0] if fields else "?"\n        parent_pid = int(fields[1]) if len(fields) > 1 and fields[1].isdigit() else 0\n        starttime = fields[19] if len(fields) > 19 else None\n        if state in ("Z", "X"):\n            return {"pid": pid, "parentPid": parent_pid, "alive": False, "state": state, "startTime": starttime}'
    if old_inspector_stat in text:
        text = text.replace(old_inspector_stat, new_inspector_stat, 1)
    elif new_inspector_stat not in text:
        raise RuntimeError("Linux runtime validation: embedded Linux inspector PPID anchor changed.")
    old_inspector_return = '        return {"pid": pid, "alive": True, "state": state, "startTime": starttime,\n                "executablePath": exe, "name": os.path.basename(exe),'
    new_inspector_return = '        return {"pid": pid, "parentPid": parent_pid, "alive": True, "state": state, "startTime": starttime,\n                "executablePath": exe, "name": os.path.basename(exe),'
    if old_inspector_return in text:
        text = text.replace(old_inspector_return, new_inspector_return, 1)
    elif new_inspector_return not in text:
        raise RuntimeError("Linux runtime validation: embedded Linux inspector process record anchor changed.")

    # Replace the Linux half of processInfo() structurally rather than relying
    # on historical exact text. The current production source also reads stat.
    process_info_re = re.compile(
        r'(function processInfo\(pid\) \{\s*if \(IS_WIN\) \{.*?\n  \})'
        r'.*?\n\}', re.S
    )
    process_info_match = process_info_re.search(text)
    if process_info_match:
        windows_process_info = process_info_match.group(1)
        linux_process_info = '''
  const n = Number(pid);
  if (!Number.isInteger(n) || n < 2) return null;
  const base = `/proc/${n}`;
  const partial = { pid: n, parentPid: 0, startTime: "", name: "", executablePath: "", args: [], commandLine: "", cwd: "" };
  try {
    partial.args = fs.readFileSync(path.join(base, "cmdline")).toString().split("\\0").filter(Boolean);
    partial.commandLine = partial.args.join(" ");
  } catch {}
  try { partial.cwd = fs.readlinkSync(path.join(base, "cwd")); } catch {}
  try {
    partial.executablePath = fs.readlinkSync(path.join(base, "exe"));
    partial.name = path.basename(partial.executablePath);
  } catch {}
  try {
    const status = fs.readFileSync(path.join(base, "status"), "utf8");
    const statusMatch = status.match(/^PPid:\\s*(\\d+)/m);
    if (statusMatch) partial.parentPid = Number(statusMatch[1]);
  } catch {}
  try {
    const stat = fs.readFileSync(path.join(base, "stat"), "utf8");
    const statEnd = stat.lastIndexOf(")");
    const fields = statEnd >= 0 ? stat.slice(statEnd + 1).trim().split(/\\s+/) : [];
    partial.startTime = String(fields[19] || "");
  } catch {}
  if (partial.args.length && partial.cwd && partial.executablePath && partial.parentPid > 0 && partial.startTime) return partial;
  const privileged = linuxPrivilegedSnapshot(0, n);
  if (privileged?.child?.alive && Number(privileged.child.pid) === n) return { ...partial, ...privileged.child };
  return partial.args.length || partial.cwd || partial.executablePath ? partial : null;
}'''
        text = text[:process_info_match.start()] + windows_process_info + linux_process_info + text[process_info_match.end():]
    elif 'const partial = { pid: n, parentPid: 0, startTime:' not in text:
        raise RuntimeError("Linux runtime validation: processInfo() function structure changed; refusing unsafe process identity patch.")


    old_proc_return = '  return { inodes: [...inodes], rows,\n    owners: [...owners.entries()].map(([pid, socketInodes]) => ({ pid, socketInodes: [...socketInodes] })) };'
    new_proc_return = '  let ownerRows = [...owners.entries()].map(([pid, socketInodes]) => ({ pid, socketInodes: [...socketInodes] }));\n  let ssOutput = "";\n  if (inodes.size) {\n    const privileged = linuxPrivilegedSnapshot(port, 0);\n    if (privileged) {\n      if (Array.isArray(privileged.owners)) ownerRows = privileged.owners;\n      if (Array.isArray(privileged.rows) && privileged.rows.length) {\n        rows.length = 0;\n        rows.push(...privileged.rows);\n      }\n      ssOutput = String(privileged.ssOutput || "");\n    }\n  }\n  return { inodes: [...inodes], rows, owners: ownerRows, ssOutput,\n    inspectionError: AJ_LINUX_PROC_INSPECT_LAST_ERROR };'
    if old_proc_return in text:
        text = text.replace(old_proc_return, new_proc_return, 1)
    elif new_proc_return not in text:
        raise RuntimeError("Linux runtime validation: proc socket-owner return anchor changed.")

    old_ss_return = '  return { output, pids: [...pids] };'
    new_ss_return = '  if (!pids.size && output.trim()) {\n    const privileged = linuxPrivilegedSnapshot(port, 0);\n    if (privileged?.ssOutput) output = String(privileged.ssOutput);\n    for (const match of output.matchAll(/pid=(\\d+)/g)) {\n      const pid = Number(match[1]); if (Number.isInteger(pid) && pid > 1) pids.add(pid);\n    }\n  }\n  return { output, pids: [...pids] };'
    if new_ss_return not in text and old_ss_return in text:
        text = text.replace(old_ss_return, new_ss_return, 1)
    elif new_ss_return not in text:
        raise RuntimeError("Linux runtime validation: ss listener snapshot anchor changed.")

    old_diag = '    `child working directory: ${child?.cwd || "(unavailable)"}`,\n    `listener belongs to launched child: ${proc.owners.length === 1 && Number(proc.owners[0].pid) === Number(pid)}`].join("\\n");'
    new_diag = '    `child working directory: ${child?.cwd || "(unavailable)"}`,\n    `child start time: ${child?.startTime || "(unavailable)"}`,\n    `listener belongs to launched child: ${proc.owners.length === 1 && Number(proc.owners[0].pid) === Number(pid)}`,\n    `privileged inspection error: ${proc.inspectionError || AJ_LINUX_PROC_INSPECT_LAST_ERROR || "(none)"}`].join("\\n");'
    if old_diag in text:
        text = text.replace(old_diag, new_diag, 1)
    elif new_diag not in text:
        raise RuntimeError("Linux runtime validation: Linux proxy diagnostics anchor changed.")

    old_exact = '  const info = processInfo(n);\n  if (!info) return null;\n  const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();'
    new_exact = '  const info = processInfo(n);\n  if (!info) return null;\n  const startTime = String(info.startTime || "");\n  if (!startTime) return null;\n  const priorStartTime = AJ_LINUX_PROXY_START_TIMES.get(n);\n  if (priorStartTime && priorStartTime !== startTime) return null;\n  AJ_LINUX_PROXY_START_TIMES.set(n, startTime);\n  const expectedScript = path.resolve(ROOT, "proxy-server.js").replace(/\\\\/g, "/").toLowerCase();'
    if old_exact in text:
        text = text.replace(old_exact, new_exact, 1)
    elif new_exact not in text:
        raise RuntimeError("Linux runtime validation: exact proxy PID start-time guard anchor changed.")

    old_pid = '    const pid = child.pid;\n    if (!Number.isInteger(pid) || pid < 1) {\n      throw new Error("Windows did not provide a PID for the detached proxy process.");\n    }\n    child.unref();'
    new_pid = '    const pid = child.pid;\n    if (!Number.isInteger(pid) || pid < 1) {\n      throw new Error("Windows did not provide a PID for the detached proxy process.");\n    }\n    if (!IS_WIN && processLabel === "HTTPS PROXY") AJ_LAUNCHED_PROXY_CHILDREN.set(Number(pid), child);\n    child.unref();'
    if old_pid in text:
        text = text.replace(old_pid, new_pid, 1)
    elif new_pid not in text:
        raise RuntimeError("Linux runtime validation: proxy ChildProcess handle registration anchor changed.")

    old_terminate = 'async function terminateExactLaunchedProxy(pid) {\n  if (!exactLaunchedProxyInfo(pid)) return false;\n  try { process.kill(Number(pid), "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n  const deadline = Date.now() + 2500;\n  while (Date.now() < deadline) {\n    if (!exactLaunchedProxyInfo(pid)) return true;\n    await new Promise(resolve => setTimeout(resolve, 100));\n  }\n  if (exactLaunchedProxyInfo(pid)) {\n    try { process.kill(Number(pid), "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n  }\n  return true;\n}'
    new_terminate = 'async function terminateExactLaunchedProxy(pid) {\n  const n = Number(pid);\n  const childHandle = AJ_LAUNCHED_PROXY_CHILDREN.get(n);\n  const verified = exactLaunchedProxyInfo(n);\n  if (!verified && (!childHandle || Number(childHandle.pid) !== n)) return false;\n  const stillAlive = () => childHandle\n    ? childHandle.exitCode === null && childHandle.signalCode === null\n    : !!exactLaunchedProxyInfo(n);\n  if (childHandle && Number(childHandle.pid) === n) {\n    if (stillAlive()) {\n      try { childHandle.kill("SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n    }\n  } else {\n    try { process.kill(n, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n  }\n  const deadline = Date.now() + 2500;\n  while (Date.now() < deadline && stillAlive()) await new Promise(resolve => setTimeout(resolve, 100));\n  if (stillAlive()) {\n    if (childHandle && Number(childHandle.pid) === n) {\n      try { childHandle.kill("SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n    } else {\n      try { process.kill(n, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }\n    }\n  }\n  AJ_LAUNCHED_PROXY_CHILDREN.delete(n);\n  return true;\n}'
    if old_terminate in text:
        text = text.replace(old_terminate, new_terminate, 1)
    elif new_terminate not in text:
        raise RuntimeError("Linux runtime validation: exact-child startup cleanup anchor changed.")

    success_anchor = '            say(`[PASS] Proxy route configured: https://${route.hostname} -> ${route.targetHost}:${route.targetPort}`);\n            return stable;'
    success_new = '            say(`[PASS] Proxy route configured: https://${route.hostname} -> ${route.targetHost}:${route.targetPort}`);\n            AJ_LAUNCHED_PROXY_CHILDREN.delete(launchedPid);\n            return stable;'
    if success_anchor in text:
        text = text.replace(success_anchor, success_new, 1)
    elif success_new not in text:
        raise RuntimeError("Linux runtime validation: successful proxy handle-release anchor changed.")

    text = text.replace(
        'await httpsResponds(port, envValue(["AJ_PUBLIC_HOST"], "ajtrade.in"))',
        'await httpsCertificateResponds(port, verifyProxyRouteConfigured().hostname)'
    )

    start_mode_anchor = "  const proxyListener = getListener(httpsPort);"
    start_mode_new = "  if (!IS_WIN) ensureLinuxProcInspectionPrivilege();" + chr(10) + start_mode_anchor
    if start_mode_anchor in text and start_mode_new not in text:
        text = text.replace(start_mode_anchor, start_mode_new, 1)

    for function_name in ("async function startProxy(options = {}) {", "async function stopProxy(options = {}) {"):
        if function_name in text:
            following = function_name + chr(10) + "  if (!IS_WIN) ensureLinuxProcInspectionPrivilege();"
            if following not in text:
                text = text.replace(function_name, following, 1)

    old_manual_launch = '  const proxyPid = await launchProxyProcess(\n    process.execPath,\n    [path.join(ROOT, "proxy-server.js")],'
    new_manual_launch = '  const proxyCommand = !IS_WIN\n    ? (process.env.AJ_HTTPS_PROXY_NODE || (fs.existsSync("/usr/local/lib/aj-algohomes-runtime/https-proxy-node")\n      ? "/usr/local/lib/aj-algohomes-runtime/https-proxy-node" : process.execPath))\n    : process.execPath;\n  const proxyPid = await launchProxyProcess(\n    proxyCommand,\n    [path.join(ROOT, "proxy-server.js")],'
    if old_manual_launch in text:
        text = text.replace(old_manual_launch, new_manual_launch, 1)
    elif new_manual_launch not in text:
        raise RuntimeError("Linux runtime validation: manual shared-proxy launcher command anchor changed.")

    if "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1" not in text or "sudo" not in text:
        raise RuntimeError("Linux runtime validation: privileged Linux process inspector marker missing.")
    production_start_at = text.index("async function startMode(mode, options)")
    production_end_at = text.index("async function startProxy(options = {})", production_start_at)
    production_body = text[production_start_at:production_end_at]
    if 'writeSharedProxyProcess(proxyStartedPid, httpsPort, "started-by-production-start");' in production_body and 'if (options["shared-proxy"]) writeSharedProxyProcess(proxyStartedPid, httpsPort, "started-by-production-start");' not in production_body:
        raise RuntimeError("Linux runtime validation: dedicated production proxy is still being recorded unconditionally as a shared proxy.")
    if 'writeSharedProxyProcess(proxyListener.pid, httpsPort, "adopted-by-production-start");' in production_body and 'if (options["shared-proxy"]) {' not in production_body:
        raise RuntimeError("Linux runtime validation: dedicated production startup still adopts shared-proxy receipt state unconditionally.")
    if "AJ_LAUNCHED_PROXY_CHILDREN" not in text or "function terminateExactLaunchedProxy(pid)" not in text:
        raise RuntimeError("Linux runtime validation: exact launched-child cleanup handle is missing.")
    launcher_path.write_text(text, encoding="utf-8", newline="")
    try:
        launcher_path.chmod(0o755)
    except OSError:
        pass


def run_embedded_launcher_validation(source_root: Path, temp_root: Path) -> None:
    # Linux procfs transformations, simulated procfs/socket tests, and Linux
    import tempfile
    import textwrap

    if os.name == "nt":
        source = Path(source_root) / "ajalgohomes.js"
        if not source.is_file():
            raise RuntimeError(f"Windows launcher validation cannot find ajalgohomes.js in the freshly cloned GitHub source: {source}")
        node = shutil.which("node")
        if not node:
            raise RuntimeError("Node.js is required to validate the Windows production launcher.")
        temp_root = Path(temp_root).resolve()
        temp_root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".windows-launcher-check-", dir=str(temp_root)) as temporary:
            launcher = Path(temporary) / "ajalgohomes.js"
            shutil.copy2(source, launcher)
            syntax = subprocess.run([node, "--check", str(launcher)], text=True, capture_output=True, timeout=30)
            if syntax.returncode:
                raise RuntimeError("Windows production launcher JavaScript syntax validation failed: " + (syntax.stderr or syntax.stdout))
            launcher_text = launcher.read_text(encoding="utf-8")
            required_windows = ("function getWindowsListeners(port)", "async function waitForProxy(port, pid, timeout = 30000)", "if (IS_WIN) {")
            missing = [marker for marker in required_windows if marker not in launcher_text]
            if missing:
                raise RuntimeError("Windows launcher validation failed; required Windows behavior is missing: " + ", ".join(missing))
        return

    if not sys.platform.startswith("linux"):
        raise RuntimeError("This launcher validation requires Linux.")

    source = Path(source_root) / "ajalgohomes.js"
    if not source.is_file():
        raise RuntimeError(f"Linux launcher validation cannot find ajalgohomes.js in the freshly cloned GitHub source: {source}")
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Linux runtime launcher validation requires Node.js after prerequisite verification.")

    temp_root = Path(temp_root).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".deployment-check-linux-", dir=str(temp_root)) as temporary:
        root = Path(temporary)
        launcher = root / "ajalgohomes.js"
        shutil.copy2(source, launcher)
        _configure_linux_launcher_runtime(launcher)
        _configure_linux_privileged_proc_inspection(launcher)
        _patch_linux_launcher_supervisor_pid_null_safety(launcher)
        first = launcher.read_bytes()
        _configure_linux_launcher_runtime(launcher)
        _configure_linux_privileged_proc_inspection(launcher)
        _patch_linux_launcher_supervisor_pid_null_safety(launcher)
        if launcher.read_bytes() != first:
            raise RuntimeError("Linux runtime validation failed: Linux launcher transformation is not idempotent.")

        patched = launcher.read_text(encoding="utf-8")
        if re.search(r"(?<![?.])(?:previousManagedBackend|finalManagedBackend|finalBackendListener|managed|reused|backendListener|proxyListener|remainingListener|listener)\.(?:supervisor|listener)?\.?pid\b", patched):
            raise RuntimeError("Linux runtime validation failed: nullable process PID reads remain unguarded.")
        if 'proxyListener && !verifiedExistingProxy && !verifiedNewProxy' not in patched:
            raise RuntimeError("Linux runtime validation failed: an absent TCP listener must not enter the existing-listener rejection branch.")
        if "proxyListener?.name" not in patched:
            raise RuntimeError("Linux runtime validation failed: proxy owner diagnostics are not null-safe.")
        if "async function startMode(" not in patched or "--internal-backend-supervisor" not in patched:
            raise RuntimeError("Linux runtime validation failed: consolidated production lifecycle/supervisor entry points are missing.")
        null_pid_smoke_code = "\n".join([
            'const assert = require("node:assert/strict");',
            'function receiptPid(record, fallback = 0) { return record?.verified && Number(record?.supervisor?.pid) > 1 ? Number(record?.supervisor?.pid) : fallback; }',
            'function proxyReady(proxyListener) { return Number(proxyListener?.pid) > 1 && (!Array.isArray(proxyListener.ownerPids) || (proxyListener.ownerPids.length === 1 && Number(proxyListener.ownerPids[0]) === Number(proxyListener?.pid))); }',
            'assert.equal(receiptPid({ verified: true, supervisor: null }, 0), 0);',
            'assert.equal(receiptPid({ verified: true, supervisor: undefined }, 0), 0);',
            'assert.equal(receiptPid({ verified: false, supervisor: { pid: 123 } }, 0), 0);',
            'assert.equal(receiptPid({ verified: true, supervisor: { pid: 123 } }, 0), 123);',
            'assert.equal(receiptPid(null, 77), 77);',
            'assert.equal(proxyReady(null), false);',
            'assert.equal(proxyReady({ pid: 443, ownerPids: [443] }), true);',
            'console.log("NULL_PID_REGRESSION_SMOKE_PASS");'
        ])
        null_pid_smoke = subprocess.run([node, "-e", null_pid_smoke_code], text=True, capture_output=True, timeout=15)
        if null_pid_smoke.returncode or "NULL_PID_REGRESSION_SMOKE_PASS" not in null_pid_smoke.stdout:
            raise RuntimeError("Linux nullable PID regression test failed: " + (null_pid_smoke.stderr or null_pid_smoke.stdout))
        required = (
            "AJ_LINUX_PROC_SOCKET_OWNER_V1", "/proc/net/tcp", "/proc/net/tcp6",
            "AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1", "sudo", "function linuxPrivilegedSnapshot(port = 0, pid = 0)",
            "function ensureLinuxProcInspectionPrivilege()", "AJ_LINUX_PROC_INSPECTOR_PY", "AJ_LAUNCHED_PROXY_CHILDREN",
            "AJ_LINUX_PROXY_START_TIMES", "socket:\\[", "function exactLaunchedProxyInfo(pid)",
            "PID 0/unknown and multiple owners are never accepted",
            "async function terminateExactLaunchedProxy(pid)",
            "function verifyProxyRouteConfigured()", "async function httpsCertificateResponds(port, hostname)",
            "AJ_LINUX_LOCAL_ORIGIN_READINESS_V1", 'websiteReachable(o, "127.0.0.1", 5000)',
            "AJ_LINUX_PROXY_BIND_ALL_IPV4_V1", 'PROXY_HOST: "0.0.0.0"',
            "rejectUnauthorized: true", "checkServerIdentity: (_host, certificate)",
            "parentPid: 0", "status.match(/^PPid:\\s*(\\d+)/m)",
        )
        missing = [item for item in required if item not in patched]
        if missing:
            raise RuntimeError("Linux runtime validation failed; configured launcher is missing: " + ", ".join(missing))
        # Regression test: the readiness TLS probe must use the selected route
        # hostname and the fresh CA actually generated under server/.runtime-cert/tls.
        tls_probe_harness = r"""
const vm=require("node:vm"),path=require("node:path"),assert=require("node:assert/strict"),src=require("node:fs").readFileSync(process.argv[2],"utf8");
const a=src.indexOf("function verifyProxyRouteConfigured()"),b=src.indexOf("function exactLaunchedProxyInfo(pid)",a);
if(a<0||b<0)throw Error("route/TLS readiness helper region missing");
let captured=null;const ca=Buffer.from("AJ-DEPLOYMENT-ROOT-CA");
const route={targetHost:"127.0.0.1",targetPort:3001,tlsCert:"server/.runtime-cert/ajalgohomes.in-tls-cert.pem",tlsKey:"server/.runtime-cert/ajalgohomes.in-tls-key.pem"};
const ctx={ROOT:"/opt/AJ",path,URL,Buffer,envValue:(names,fallback)=>names[0]==="AJ_PUBLIC_ORIGIN"?"https://ajalgohomes.in":fallback,
 readProxyRoutes:()=>({routes:{"ajalgohomes.in":route}}),
 fs:{existsSync:p=>p.endsWith("ajalgohomes.in-tls-cert.pem")||p.endsWith("ajalgohomes.in-tls-key.pem")||p.endsWith("/tls/ajalgohomes.in-local-root-ca.pem"),readFileSync:p=>{if(!p.endsWith("/tls/ajalgohomes.in-local-root-ca.pem"))throw Error("unexpected CA path "+p);return ca;}},
 https:{request:(options,callback)=>{captured=options;const req={on(){return req;},end(){callback({resume(){}});}};return req;}},
 require:name=>name==="node:tls"?{checkServerIdentity:()=>undefined}:require(name),appendLog:()=>{}};
vm.runInNewContext(src.slice(a,b)+"\nthis.api={verifyProxyRouteConfigured,httpsCertificateResponds};",ctx);
(async()=>{const selected=ctx.api.verifyProxyRouteConfigured();if(selected.hostname!=="ajalgohomes.in")throw Error("selected route hostname mismatch");
 const ok=await ctx.api.httpsCertificateResponds(443,selected.hostname);assert.equal(ok,true);assert.equal(captured.servername,"ajalgohomes.in");assert.equal(captured.headers.host,"ajalgohomes.in");assert.equal(captured.rejectUnauthorized,true);assert.deepEqual(Buffer.from(captured.ca),ca);console.log("SELECTED_HOST_AND_DEPLOYMENT_CA_READINESS_PASS");})().catch(e=>{console.error(e);process.exitCode=1});
"""
        tls_harness_path = root / "linux-proxy-tls-readiness-harness.cjs"
        tls_harness_path.write_text(textwrap.dedent(tls_probe_harness), encoding="utf-8")
        tls_harness = subprocess.run([node, str(tls_harness_path), str(launcher)], text=True, capture_output=True, timeout=20)
        if tls_harness.returncode or "SELECTED_HOST_AND_DEPLOYMENT_CA_READINESS_PASS" not in tls_harness.stdout:
            raise RuntimeError("Linux proxy TLS readiness regression test failed: " + (tls_harness.stderr or tls_harness.stdout))
        local_origin_harness = r"""
const vm=require("node:vm"),fs=require("node:fs"),assert=require("node:assert/strict"),src=fs.readFileSync(process.argv[2],"utf8");
const a=src.indexOf("function originHealthy(origin)"),b=src.indexOf("\nfunction getWindowsListeners",a);
if(a<0||b<0)throw Error("originHealthy helper region missing");
const calls=[];const ctx={Promise,websiteReachable:(origin,address,timeout)=>{calls.push({origin,address,timeout});return Promise.resolve(true);}};
vm.runInNewContext(src.slice(a,b)+"\nthis.api={originHealthy};",ctx);
(async()=>{const ok=await ctx.api.originHealthy("https://ajalgohomes.in");assert.equal(ok,true);assert.equal(calls[0].address,"127.0.0.1");assert.equal(calls[0].origin,"https://ajalgohomes.in");console.log("LOCAL_ORIGIN_READINESS_LOOPBACK_SNI_TARGET_PASS");})().catch(e=>{console.error(e);process.exitCode=1});
"""
        local_origin_path = root / "linux-local-origin-readiness-harness.cjs"
        local_origin_path.write_text(textwrap.dedent(local_origin_harness), encoding="utf-8")
        local_origin_result = subprocess.run([node, str(local_origin_path), str(launcher)], text=True, capture_output=True, timeout=20)
        if local_origin_result.returncode or "LOCAL_ORIGIN_READINESS_LOOPBACK_SNI_TARGET_PASS" not in local_origin_result.stdout:
            raise RuntimeError("Linux local-origin readiness regression test failed: " + (local_origin_result.stderr or local_origin_result.stdout))
        inspector_match = re.search(r"const AJ_LINUX_PROC_INSPECTOR_PY = String.raw`(.*?)`;", patched, re.S)
        if not inspector_match:
            raise RuntimeError("Linux runtime validation failed: embedded privileged Python proc inspector is missing.")
        inspector_code = inspector_match.group(1)
        try:
            compile(inspector_code, "<linux-process-inspector>", "exec")
        except SyntaxError as error:
            raise RuntimeError(f"Linux embedded process inspector syntax failed: {error}") from error
        # The embedded inspector is intentionally Linux-only: it reads /proc.
        # Always compile-check its source on every platform, but execute the
        # live /proc smoke test only when the deployment host is Linux.
        if sys.platform.startswith("linux"):
            proc_smoke = subprocess.run(
                [sys.executable, "-S", "-c", inspector_code, "0", str(os.getpid())],
                text=True, capture_output=True, timeout=15
            )
            if proc_smoke.returncode:
                raise RuntimeError("Linux /proc self-inspection smoke test failed: " + (proc_smoke.stderr or proc_smoke.stdout))
            try:
                proc_data = json.loads(proc_smoke.stdout)
            except ValueError as error:
                raise RuntimeError("Linux /proc self-inspector returned invalid JSON.") from error
            if not proc_data.get("child") or int(proc_data["child"].get("pid", 0)) != os.getpid():
                raise RuntimeError("Linux /proc self-inspector could not identify its own live process.")
            if int(proc_data["child"].get("parentPid", 0)) < 1:
                raise RuntimeError("Linux /proc self-inspector did not report the current process parent PID.")
        syntax = subprocess.run([node, "--check", str(launcher)], text=True, capture_output=True, timeout=30)
        if syntax.returncode:
            raise RuntimeError("Linux launcher JavaScript syntax validation failed: " + (syntax.stderr or syntax.stdout))

        # Run the exact helper code from the generated launcher against simulated
        # ss and procfs snapshots. PID 0 is intentionally never a valid owner.
        harness = r"""
const vm=require("node:vm"), path=require("node:path"), state={tcp4:"",tcp6:"",pids:[111],privOwners:null,inode:"9001",ss:""};
const fs={readFileSync(p){if(p==="/proc/net/tcp")return state.tcp4;if(p==="/proc/net/tcp6")return state.tcp6;throw Error(p)},
 readdirSync(p){if(p==="/proc")return state.pids.map(pid=>({name:String(pid),isDirectory:()=>true}));if(/^\/proc\/\d+\/fd$/.test(p))return ["4"];throw Error(p)},
 readlinkSync(p){if(/^\/proc\/\d+\/fd\/4$/.test(p))return `socket:[${state.inode}]`;throw Error(p)}};
const processInfo=pid=>({pid,name:"https-proxy-node",executablePath:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node",commandLine:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node /opt/aj/proxy-server.js",cwd:"/opt/aj"});
const execFileSync=(cmd,args)=>{if(cmd==="ss")return state.ss;if(cmd==="sudo")return JSON.stringify({owners:state.privOwners||state.pids.map(pid=>({pid,socketInodes:[state.inode]})),rows:[],inodes:["9001"],ssOutput:state.ss,child:null});throw Error("unexpected command "+cmd)}, IS_WIN=false, ROOT="/opt/aj";
const src=require("node:fs").readFileSync(process.argv[2],"utf8"), a=src.indexOf("// AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1"), b=src.indexOf("function getListenerBindings(port)",a);
if(a<0||b<0)throw Error("actual configured launcher helper region missing");
const ctx={fs,path,process:{getuid:()=>1000,pid:999},execFileSync,processInfo,IS_WIN,ROOT,getWindowsListeners:()=>[]};
vm.runInNewContext(src.slice(a,b)+"\nthis.api={getListener,linuxTcpListenerSnapshot};",ctx);
function row(v6=false,inode="9001"){const addr=v6?"00000000000000000000000000000000":"00000000";return `sl local_address rem_address st tx_queue:rx_queue tr:tm->when retrnsmt uid timeout inode\n 0: ${addr}:01BB 00000000:0000 0A 00000000:00000000 00:00000000 00000000 0 0 ${inode}\n`;}
function reset(){Object.assign(state,{tcp4:"",tcp6:"",pids:[111],privOwners:null,inode:"9001",ss:""})}
function check(name,setup,expected){reset();setup();const got=ctx.api.getListener(443);if(expected==="ambiguous"?!(got&&got.pid===0&&got.ambiguous):!(got&&got.pid===expected))throw Error(name+" failed: "+JSON.stringify(got));}
check("A ss PID matches child",()=>{state.tcp4=row();state.ss='LISTEN 0 511 0.0.0.0:443 0.0.0.0:* users:(("https-proxy-node",pid=111,fd=4))'},111);
check("B ss PID 0 privileged proc inode finds hidden child",()=>{state.tcp4=row();state.pids=[];state.privOwners=[{pid:111,socketInodes:["9001"]}];state.ss='LISTEN 0 511 0.0.0.0:443 0.0.0.0:* users:(("unknown",pid=0,fd=4))'},111);
check("C unrelated listener reported, not adopted",()=>{state.tcp4=row();state.pids=[222];state.ss='LISTEN 0 511 0.0.0.0:443 0.0.0.0:* users:(("node",pid=222,fd=4))'},222);
check("E unrelated listener differs from child",()=>{state.tcp4=row();state.pids=[222]},222);
check("F IPv4 wildcard",()=>{state.tcp4=row(false)},111);
check("G IPv6 wildcard",()=>{state.tcp6=row(true)},111);
check("H multiple owners ambiguous",()=>{state.tcp4=row();state.pids=[111,222]},"ambiguous");
// D: exact child identity rejects an exited process (ESRCH).
const x=src.indexOf("function exactLaunchedProxyInfo(pid)"),y=src.indexOf("function linuxListenerDiagnostics",x);
const dead={process:{env:{},kill(){const e=Error("gone");e.code="ESRCH";throw e}},processInfo:()=>null,path,fs:{realpathSync:x=>x},ROOT};
vm.runInNewContext(src.slice(x,y)+"\nthis.exact=exactLaunchedProxyInfo;",dead);
if(dead.exact(111)!==null)throw Error("D exited child was accepted");
// The wait gate compares the sole resolved socket owner with the launched PID.
if(!src.includes("Number(listener?.pid) === launchedPid")||!src.includes("listener.ambiguous"))throw Error("C/E/H ownership gate missing");
console.log("A-H simulated Linux socket-owner checks passed");
const helperStart=src.indexOf("// AJ_LINUX_PRIVILEGED_PROC_INSPECTION_V1"), procEnd=src.indexOf("function getProcessSnapshot()",helperStart);
const fakeChild={pid:4242,alive:true,state:"S",startTime:"123456",name:"https-proxy-node",executablePath:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node",args:["/usr/local/lib/aj-algohomes-runtime/https-proxy-node","/opt/aj/proxy-server.js"],commandLine:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node /opt/aj/proxy-server.js",cwd:"/opt/aj"};
const fallbackCtx={IS_WIN:false,ROOT:"/opt/aj",process:{getuid:()=>1000,pid:777,env:{AJ_HTTPS_PROXY_NODE:"/usr/local/lib/aj-algohomes-runtime/https-proxy-node"},execPath:"/usr/bin/node",kill(){}},processInfo:pid=>Number(pid)===4242?fakeChild:null,execFileSync:(cmd,args)=>{if(cmd==="sudo"&&args[0]==="-n")return JSON.stringify({child:fakeChild});throw Error("unexpected inspector command "+cmd)},fs:{readFileSync(){throw Error("proc metadata denied")},readlinkSync(){throw Error("proc metadata denied")},realpathSync(x){return x}},path,spawnSync:()=>({status:0})};
vm.runInNewContext(src.slice(helperStart,procEnd)+"\nthis.exact=exactLaunchedProxyInfo;",fallbackCtx);
const verified=fallbackCtx.exact(4242);
if(!verified||verified.startTime!=="123456"||verified.cwd!=="/opt/aj"||verified.args[1]!=="/opt/aj/proxy-server.js")throw Error("Linux privileged process metadata fallback did not verify the exact capability-bearing child");
console.log("AJ runtime privileged process metadata fallback passed");
const cleanStart=src.indexOf("async function terminateExactLaunchedProxy(pid)"), cleanEnd=src.indexOf("function getListener(port)",cleanStart);
const childHandle={pid:5252,exitCode:null,signalCode:null,killed:null,kill(signal){this.killed=signal;this.exitCode=0;return true}};
const childMap=new Map([[5252,childHandle]]);
const cleanupCtx={AJ_LAUNCHED_PROXY_CHILDREN:childMap,exactLaunchedProxyInfo:()=>null,process:{kill(){throw Error("cleanup must not signal an unverified PID")}},setTimeout};
vm.runInNewContext(src.slice(cleanStart,cleanEnd)+"\nthis.cleanup=terminateExactLaunchedProxy;",cleanupCtx);
(async()=>{const ok=await cleanupCtx.cleanup(5252);if(!ok||childHandle.killed!=="SIGTERM"||childMap.has(5252))throw Error("Linux exact ChildProcess-handle cleanup failed");const unrelated=await cleanupCtx.cleanup(6262);if(unrelated!==false)throw Error("AJ runtime cleanup accepted an unrelated PID");console.log("AJ runtime exact-child failure cleanup passed")})().catch(error=>{console.error(error);process.exitCode=1});


"""
        harness_path = root / "linux-procfs-harness.cjs"
        harness_path.write_text(textwrap.dedent(harness), encoding="utf-8")
        run_harness = subprocess.run([node, str(harness_path), str(launcher)], text=True, capture_output=True, timeout=30)
        if run_harness.returncode:
            raise RuntimeError("Linux runtime compatibility simulated Linux socket-owner checks failed: " + (run_harness.stderr or run_harness.stdout))

        # isolation, and shared-route retention are validated from this same
        # generated launcher plus the actual orchestrator functions.
        if "async function terminateExactLaunchedProxy(pid)" not in patched or 'processMatches(rootPid, "proxy")' not in patched:
            raise RuntimeError("Linux runtime validation failed: proxy stop/restart ownership guards are missing.")
        if "const verified = exactLaunchedProxyInfo(n)" not in patched or 'childHandle.kill("SIGTERM")' not in patched or "AJ_LAUNCHED_PROXY_CHILDREN" not in patched:
            raise RuntimeError("Linux runtime validation failed: startup-failure cleanup is not restricted to the exact launched child handle/identity.")
        stop_start = patched.index("async function stopProxy(options = {})")
        stop_body = patched[stop_start:patched.index("async function main()", stop_start)]
        if "Number(listener?.pid) > 1" not in stop_body or "Refusing to stop any process" not in stop_body:
            raise RuntimeError("Linux runtime validation failed: stop command does not refuse unknown/unrelated listener owners.")
        with tempfile.TemporaryDirectory(prefix=".deployment-check-linux-", dir=str(temp_root)) as route_temp:
            route_root = Path(route_temp)
            (route_root / "proxy-server.js").write_text("AJ_MULTI_HOST_PROXY_V1\\nconst ROUTES_FILE\\nfunction routeFor(\\nNumber(route.targetPort)", encoding="utf-8")
            (route_root / "proxy-routes.json").write_text(json.dumps({"routes": {"old.example": {"targetPort": 9999}, "selected.example": {"targetPort": 3001}}}), encoding="utf-8")
            _configure_linux_direct_proxy_route(route_root, {"ingress_mode": "https-443-direct", "hostname": "selected.example", "backend_port": 3101})
            routes = json.loads((route_root / "proxy-routes.json").read_text(encoding="utf-8"))["routes"]
            if list(routes) != ["selected.example"] or routes["selected.example"]["targetPort"] != 3101:
                raise RuntimeError("Linux runtime validation failed: direct-443 route is not isolated to the selected hostname.")

        shared_source = inspect.getsource(configure_shared_proxy)
        if not any(anchor in shared_source for anchor in ('routes[host] = {', 'routes[host] = primary_route')) or 'cfg["routes"] = routes' not in shared_source or 'routes.clear()' in shared_source:
            raise RuntimeError("Linux runtime validation failed: shared-proxy route preservation is not present.")

        # Confirm the freshly cloned GitHub source provides the canonical launcher,
        # then apply Linux-only transformations before post-install validation.
        # Keep the repository launcher and apply only Linux-specific runtime configuration.
        deploy_source = inspect.getsource(local_deploy)
        source_anchor = 'if not (dest / "ajalgohomes.js").is_file():'
        configuration_anchor = 'if sys.platform.startswith("linux"):'
        linux_configuration_anchor = '_configure_linux_launcher_runtime(dest / "ajalgohomes.js")'
        linux_runtime_anchor = '_configure_linux_privileged_proc_inspection(dest / "ajalgohomes.js")'
        if (source_anchor not in deploy_source or configuration_anchor not in deploy_source
                or linux_configuration_anchor not in deploy_source or linux_runtime_anchor not in deploy_source
                or deploy_source.index(source_anchor) > deploy_source.index(linux_configuration_anchor)
                or deploy_source.index(linux_configuration_anchor) > deploy_source.index(linux_runtime_anchor)):
            raise RuntimeError("Linux-only launcher configuration order or OS guard changed.")


    print("[PASS] Linux runtime validation.", flush=True)

def main():
    if not sys.platform.startswith("linux"):
        raise RuntimeError("This deployment engine requires Linux.")
    if _is_wsl_environment():
        raise RuntimeError("This deployment engine requires a native Linux host.")
    import argparse
    parser = argparse.ArgumentParser(description="AJ AlgoHomes Linux production deployment engine")
    parser.add_argument("--mode", choices=("1", "2", "3", "4", "5"), required=False,
                        help="1=audit, 2=local deployment, 3=hosted deployment, 4=server diagnostics, 5=exit")
    args = parser.parse_args()
    print("AJ ALGOHOMES PRODUCTION DEPLOYMENT", flush=True)
    print(f"OPERATING SYSTEM: {platform.platform()}\\nDEPLOYMENT ROUTE: LINUX", flush=True)
    choices = [int(args.mode)] if args.mode is not None else None
    while True:
        n = choices.pop(0) if choices else show_menu()
        if n == 5:
            print("Exit selected.")
            return 0
        try:
            if n == 1:
                root = input(f"Existing AjAlgoHomes project path [{DEFAULT_LINUX}]: ").strip() or str(DEFAULT_LINUX)
                audit_local(Path(root), KIT_ROOT / "deployment-audit")
                print("Audit complete. No project files or services changed.")
            elif n == 2:
                local_deploy()
            elif n == 3:
                hosted_deploy()
            elif n == 4:
                diagnostics_menu()
        except KeyboardInterrupt:
            print("\\nOperation cancelled by user.", flush=True)
            if args.mode is not None:
                return 130
        except Exception as exc:
            print(f"\\nDEPLOYMENT STOPPED: {exc}", file=sys.stderr, flush=True)
            if args.mode is not None:
                return 1
        if args.mode is not None:
            return 0



# R14 server diagnostics and pre-start validation
def _r14_auth_state(root: Path) -> dict:
    """Inspect first-run state using the application's actual SQLite auth database."""
    import sqlite3, hashlib
    root = Path(root).expanduser().resolve()
    data_dir = root / "server" / "uiauth" / "data"
    bootstrap = data_dir / "first-run-bootstrap.json"
    db_path = data_dir / "aj-auth.sqlite"
    token_paths = [
        root / "server" / ".runtime-cert" / "first-run-launch-token.txt",
        root / ".logs" / "first-run-launch-token.txt",
    ]
    state = {"root": root, "data_dir": data_dir, "bootstrap": bootstrap,
             "db": db_path, "token_paths": token_paths, "account_count": None,
             "db_valid": False, "bootstrap_valid": False, "token_valid": False,
             "email": None, "reason": ""}
    if db_path.is_file():
        try:
            with sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=5) as db:
                table = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='aj_users'").fetchone()
                if table:
                    state["account_count"] = int(db.execute("SELECT COUNT(*) FROM aj_users").fetchone()[0])
                    state["db_valid"] = True
                else:
                    state["reason"] = "The auth database does not contain the expected aj_users table."
        except (sqlite3.Error, OSError) as exc:
            state["reason"] = f"Auth database could not be safely inspected: {exc}"
    else:
        state["reason"] = "Auth database is not present."
    if bootstrap.is_file():
        try:
            payload = json.loads(bootstrap.read_text(encoding="utf-8"))
            email = str(payload.get("email", "")).strip().lower()
            token_hash = str(payload.get("tokenHash", "")).strip().lower()
            if (re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email)
                    and re.fullmatch(r"[0-9a-f]{64}", token_hash)):
                state["bootstrap_valid"] = True
                state["email"] = email
                state["token_hash"] = token_hash
            else:
                state["reason"] = "Bootstrap JSON is missing a valid email or SHA-256 tokenHash."
        except (OSError, ValueError, AttributeError) as exc:
            state["reason"] = f"Bootstrap JSON is invalid: {exc}"
    tokens = []
    for token_path in token_paths:
        try:
            if token_path.is_file():
                candidate = token_path.read_text(encoding="utf-8").strip()
                if candidate:
                    tokens.append(candidate)
        except OSError:
            continue
    if state["bootstrap_valid"]:
        expected = state["token_hash"]
        state["token_valid"] = any(
            secrets.compare_digest(hashlib.sha256(value.encode("utf-8")).hexdigest(), expected)
            for value in tokens
        )
    state["token_present"] = bool(tokens)
    return state


def _r14_print_result(name: str, status: str, detail: str, action: str = "") -> dict:
    marker = {"PASS": "[PASS]", "WARNING": "[WARNING]", "FAIL": "[FAIL]"}.get(status, "[INFO]")
    print(f"{marker} {name}: {detail}")
    if action:
        print(f"        Recommended action: {action}")
    return {"name": name, "status": status, "detail": detail, "action": action}


def _r14_run(cmd, timeout=12):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
    except (OSError, subprocess.SubprocessError) as exc:
        return subprocess.CompletedProcess(cmd, 127, "", str(exc))


def _r14_runtime_diagnostic():
    results = []
    for label, candidates, version_args in (
        ("Node.js", ("node",), ("--version",)),
        ("npm", ("npm",), ("--version",)),
        ("Python 3", ("python3",), ("--version",)),
        ("pip", ("pip3", "pip"), ("--version",)),
        ("Astral UV", ("uv",), ("--version",)),
    ):
        executable = next((shutil.which(x) for x in candidates if shutil.which(x)), None)
        if not executable:
            results.append(_r14_print_result(label, "WARNING", "Not found on the current process PATH.",
                                             "Install the supported runtime or add its executable directory to the user's persistent login PATH."))
            continue
        probe = _r14_run([executable, *version_args], timeout=8)
        output = (probe.stdout or probe.stderr).strip().splitlines()
        results.append(_r14_print_result(label, "PASS" if probe.returncode == 0 else "FAIL",
                                         f"{executable} — {output[0] if output else 'version probe returned no output'}",
                                         "" if probe.returncode == 0 else "Repair the runtime installation and retry."))
    path_entries = [x for x in os.environ.get("PATH", "").split(os.pathsep) if x]
    results.append(_r14_print_result("Current PATH", "PASS" if path_entries else "WARNING",
                                     f"{len(path_entries)} executable search directories are active in this process."))
    profile_files = [Path.home() / x for x in (".profile", ".bash_profile", ".bashrc", ".zprofile")]
    profile_hits = []
    for profile in profile_files:
        try:
            if profile.is_file() and re.search(r"(?im)^\s*(?:export\s+)?PATH\s*=", profile.read_text(errors="replace")):
                profile_hits.append(profile.name)
        except OSError:
            pass
    results.append(_r14_print_result("Persistent login PATH", "PASS" if profile_hits else "WARNING",
                                     "PATH entries found in " + ", ".join(profile_hits) if profile_hits else "No explicit PATH assignment found in common login profiles.",
                                     "Check the login shell profile used by the deployment account; non-interactive sudo sessions may have a different PATH."))
    return results


def _r14_diagnostic_superadmin(root: Path, allow_repair=True):
    import hashlib
    print("\nFIRST-TIME SUPERADMIN SETUP")
    state = _r14_auth_state(root)
    results = []
    if state["db_valid"] and state["account_count"] > 0:
        results.append(_r14_print_result("SuperAdmin setup", "PASS",
                                         f"Setup is complete; {state['account_count']} account record(s) exist."))
        # The application invalidates these after successful registration. Remove only
        # stale first-run authorization artifacts once the database confirms completion.
        stale = []
        for path in [state["bootstrap"], *state["token_paths"]]:
            if path.is_file():
                stale.append(path)
        if stale:
            for path in stale:
                try:
                    path.unlink()
                except OSError as exc:
                    results.append(_r14_print_result("Stale setup authorization", "WARNING",
                                                     f"Could not invalidate {path}: {exc}",
                                                     "Remove the stale authorization file with the application stopped only if it is confirmed unused."))
            if all(not p.exists() for p in stale):
                results.append(_r14_print_result("Setup authorization", "PASS",
                                                 "Stale bootstrap/token files were invalidated because an account already exists."))
        return results
    if not state["db_valid"]:
        results.append(_r14_print_result("Auth database", "FAIL", state["reason"] or "The auth database cannot confirm account state.",
                                         "Restore/repair the application auth database before attempting token recovery. No token was generated."))
        return results
    if state["account_count"] != 0:
        return results
    if not state["bootstrap"].is_file() or not state["bootstrap_valid"]:
        results.append(_r14_print_result("Bootstrap JSON", "FAIL",
                                         state["reason"] or "Bootstrap JSON is missing or invalid.",
                                         "Restore the matching bootstrap record from a protected backup. A new bootstrap record is not guessed automatically."))
        return results
    results.append(_r14_print_result("Bootstrap JSON", "PASS",
                                     f"Valid first-run bootstrap exists for {state['email']}."))
    if state["token_valid"]:
        results.append(_r14_print_result("First-run token", "PASS",
                                         "A token file matches the bootstrap SHA-256 hash. Token contents are not displayed."))
    else:
        results.append(_r14_print_result("First-run token", "FAIL",
                                         "Setup is pending, but no existing token matches the bootstrap authorization hash.",
                                         "Regenerate a token only after confirming the database still contains zero users."))
        if allow_repair:
            answer = input("Regenerate the missing/invalid first-run token and update bootstrap authorization? [y/N]: ").strip().lower()
            if answer in ("y", "yes"):
                # Re-read immediately before mutation to prevent a race with account creation.
                fresh = _r14_auth_state(root)
                if not fresh["db_valid"] or fresh["account_count"] != 0 or not fresh["bootstrap_valid"]:
                    results.append(_r14_print_result("Token recovery", "FAIL",
                                                     "Setup state changed or cannot be verified; no token was created."))
                else:
                    token = secrets.token_urlsafe(32)
                    payload = json.loads(fresh["bootstrap"].read_text(encoding="utf-8"))
                    payload["tokenHash"] = hashlib.sha256(token.encode("utf-8")).hexdigest()
                    fresh["bootstrap"].parent.mkdir(parents=True, exist_ok=True)
                    fd, tmp_name = tempfile.mkstemp(prefix=".first-run-bootstrap.", dir=str(fresh["bootstrap"].parent))
                    try:
                        with os.fdopen(fd, "w", encoding="utf-8") as stream:
                            json.dump(payload, stream, indent=2)
                            stream.write("\n")
                            stream.flush()
                            os.fsync(stream.fileno())
                        os.chmod(tmp_name, 0o600)
                        os.replace(tmp_name, fresh["bootstrap"])
                    except Exception:
                        try: os.unlink(tmp_name)
                        except OSError: pass
                        raise
                    for token_path in fresh["token_paths"]:
                        token_path.parent.mkdir(parents=True, exist_ok=True)
                        fd, token_tmp = tempfile.mkstemp(prefix=".first-run-token.", dir=str(token_path.parent))
                        try:
                            with os.fdopen(fd, "w", encoding="utf-8") as stream:
                                stream.write(token + "\n")
                                stream.flush()
                                os.fsync(stream.fileno())
                            os.chmod(token_tmp, 0o600)
                            os.replace(token_tmp, token_path)
                        except Exception:
                            try: os.unlink(token_tmp)
                            except OSError: pass
                            raise
                    results.append(_r14_print_result("Token recovery", "PASS",
                                                     "A new protected token was generated and both protected token files were updated. The token itself was not displayed."))
    return results


def _r14_env_values(root: Path) -> dict:
    env = {}
    try:
        env.update(_read_env_file(root / ".env"))
    except Exception:
        pass
    env.update({k: v for k, v in os.environ.items() if k.startswith("AJ_") or k in ("PROXY_HOST",)})
    return env


def _r14_domain_diagnostic(root: Path):
    print("\nDOMAIN, HOSTNAME AND ORIGIN")
    env = _r14_env_values(root)
    host = str(env.get("AJ_PUBLIC_HOST", "")).strip().lower()
    origin = str(env.get("AJ_PUBLIC_ORIGIN", "")).strip()
    results = []
    system_host = socket.gethostname()
    results.append(_r14_print_result("Server hostname", "PASS" if system_host else "WARNING", system_host or "Unavailable."))
    if not host:
        results.append(_r14_print_result("Selected domain", "WARNING", "AJ_PUBLIC_HOST is not configured.",
                                         "Set AJ_PUBLIC_HOST during deployment/publish configuration."))
    else:
        try:
            parsed = parse_https_origin(origin or host, require_public_hostname=False)
            status = "PASS" if parsed["hostname"] == host else "FAIL"
            results.append(_r14_print_result("Selected domain / public origin", status,
                                             f"Host={host}; origin={origin or '(not set)'}",
                                             "" if status == "PASS" else "Align AJ_PUBLIC_HOST and AJ_PUBLIC_ORIGIN with the selected certificate and proxy route."))
        except Exception as exc:
            results.append(_r14_print_result("Public origin", "FAIL", str(exc),
                                             "Use a valid HTTPS origin without a path, query or fragment."))
    for key in ("AJ_BACKEND_PORT", "AJ_FRONTEND_PORT", "AJ_HTTPS_PORT"):
        value = env.get(key)
        if value:
            try:
                valid = 1 <= int(value) <= 65535
            except (TypeError, ValueError):
                valid = False
            results.append(_r14_print_result(key, "PASS" if valid else "FAIL", str(value),
                                             "" if valid else "Set a valid TCP port from 1 to 65535."))
    return results


def _r14_encryption_diagnostic(root: Path, allow_repair=True):
    print("\nCONFIGURATION ENCRYPTION")
    env = _r14_env_values(root)
    key = str(env.get("AJ_CONFIG_ENCRYPTION_KEY", "")).strip()
    # Look for strong indicators of encrypted persisted settings, without dumping values.
    encrypted_files = []
    for base in (root / "server", root / "config", root / "data"):
        if not base.exists():
            continue
        for current, dirs, files in os.walk(base):
            dirs[:] = [d for d in dirs if d not in {"node_modules", ".git", "__pycache__"}]
            for name in files:
                path = Path(current) / name
                if path.stat().st_size > 2_000_000:
                    continue
                low = name.lower()
                if any(token in low for token in ("encrypted", "secrets.enc", "credentials.enc", "settings.enc")):
                    encrypted_files.append(path)
                    continue
                if path.suffix.lower() in {".json", ".json5"}:
                    try:
                        sample = path.read_text(encoding="utf-8", errors="ignore")[:500_000].lower()
                        if re.search(r'"(?:ciphertext|encryptedvalue|encrypted_value|encrypteddata|encrypted_data|sealedvalue)"\s*:', sample):
                            encrypted_files.append(path)
                    except OSError:
                        pass
    if key:
        # Never print or hash-display the secret; only report presence and basic strength.
        good = len(key) >= 32
        _r14_print_result("AJ_CONFIG_ENCRYPTION_KEY", "PASS" if good else "WARNING",
                          "Present; value withheld." if good else "Present but shorter than 32 characters; value withheld.",
                          "" if good else "Confirm the application's documented key-length requirement before changing it.")
        return []
    if encrypted_files:
        _r14_print_result("AJ_CONFIG_ENCRYPTION_KEY", "FAIL",
                          f"Key is missing while {len(encrypted_files)} possible encrypted configuration file(s) exist.",
                          "Restore the original key from a protected backup. Do not generate a replacement; it cannot decrypt existing data.")
        return [{"status": "FAIL", "name": "Encryption key", "detail": "Missing while encrypted data may exist."}]
    _r14_print_result("AJ_CONFIG_ENCRYPTION_KEY", "WARNING",
                      "Not configured; no encrypted settings were detected by the conservative file scan.",
                      "Generate a key only if the application feature requiring configuration encryption is enabled.")
    if allow_repair:
        answer = input("Generate and persist AJ_CONFIG_ENCRYPTION_KEY because no encrypted settings were detected? [y/N]: ").strip().lower()
        if answer in ("y", "yes"):
            generated = secrets.token_urlsafe(48)
            env_path = root / ".env"
            _publish_write_env(env_path, {"AJ_CONFIG_ENCRYPTION_KEY": generated})
            try: os.chmod(env_path, 0o600)
            except OSError: pass
            _r14_print_result("Encryption key generation", "PASS",
                              "A new key was saved to the protected .env file. The value was not displayed.")
    return []


def _r14_dns_diagnostic(host: str):
    print("\nDNS DIAGNOSTICS")
    if not host:
        return [_r14_print_result("DNS", "WARNING", "No selected public hostname is configured.")]
    results = []
    for resolver in ("1.1.1.1", "8.8.8.8"):
        dig = shutil.which("dig")
        if dig:
            for record in ("A", "AAAA"):
                probe = _r14_run([dig, "+time=3", "+tries=1", "+short", record, host, "@" + resolver], timeout=6)
                answers = [x.strip() for x in probe.stdout.splitlines() if x.strip()]
                results.append(_r14_print_result(f"Public DNS {record} via {resolver}",
                                                 "PASS" if answers else "WARNING",
                                                 ", ".join(answers) if answers else "No answer or resolver unavailable.",
                                                 "Check the DNS provider's records and remove stale AAAA records if IPv6 ingress is not configured." if record == "AAAA" else "Confirm the public A record points to this server's public address."))
        else:
            results.append(_r14_print_result("Public DNS", "WARNING", "dig is not installed; public recursive DNS could not be queried.",
                                             "Install dnsutils/bind-utils or use an available DNS diagnostic tool."))
            break
    if dig:
        ns_probe = _r14_run([dig, "+time=3", "+tries=1", "+short", "NS", host], timeout=6)
        nameservers = [x.strip().rstrip(".") for x in ns_probe.stdout.splitlines() if x.strip()]
        if nameservers:
            for nameserver in nameservers[:6]:
                auth_probe = _r14_run([dig, "+time=3", "+tries=1", "+short", "A", host, "@" + nameserver], timeout=6)
                answers = [x.strip() for x in auth_probe.stdout.splitlines() if x.strip()]
                results.append(_r14_print_result(f"Authoritative DNS via {nameserver}",
                                                 "PASS" if answers else "WARNING",
                                                 ", ".join(answers) if answers else "No authoritative A answer returned.",
                                                 "Confirm the authoritative zone contains the expected apex A record." if not answers else ""))
        else:
            results.append(_r14_print_result("Authoritative DNS", "WARNING",
                                             "No authoritative nameservers could be discovered."))
    try:
        local = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
        local_values = sorted({item[4][0] for item in local})
        results.append(_r14_print_result("Local resolver", "PASS" if local_values else "WARNING",
                                         ", ".join(local_values) if local_values else "No local resolver answer."))
    except OSError as exc:
        results.append(_r14_print_result("Local resolver", "FAIL", str(exc),
                                         "Inspect /etc/resolv.conf, systemd-resolved and local DNS overrides."))
    hosts = Path("/etc/hosts")
    if hosts.is_file():
        matches = [line.strip() for line in hosts.read_text(errors="replace").splitlines()
                   if not line.lstrip().startswith("#") and re.search(rf"(?i)(?:^|\s){re.escape(host)}(?:\s|$)", line)]
        results.append(_r14_print_result("/etc/hosts override", "WARNING" if matches else "PASS",
                                         " | ".join(matches) if matches else "No matching local hostname override found.",
                                         "Review only the matching hostname entry; preserve unrelated host mappings." if matches else ""))
    return results


def _r14_network_diagnostic(root: Path):
    print("\nPROXY AND NETWORK BINDINGS")
    env = _r14_env_values(root)
    routes_path = root / "proxy-routes.json"
    results = []
    ss = shutil.which("ss")
    listener_output = ""
    if ss:
        probe = _r14_run([ss, "-lntp"], timeout=10)
        listener_output = probe.stdout
        for label, key, fallback in (("Backend", "AJ_BACKEND_PORT", "3001"),
                                     ("Frontend", "AJ_FRONTEND_PORT", "5173"),
                                     ("HTTPS ingress", "AJ_HTTPS_PORT", "443")):
            port = str(env.get(key, fallback))
            matches = [line.strip() for line in listener_output.splitlines() if re.search(rf":{re.escape(port)}(?:\s|$)", line)]
            results.append(_r14_print_result(f"{label} listener TCP/{port}", "PASS" if matches else "WARNING",
                                             " | ".join(matches) if matches else "No listener currently detected.",
                                             "Confirm the configured service is started and bound to the intended interface." if not matches else ""))
    else:
        results.append(_r14_print_result("Socket inspection", "WARNING", "ss is unavailable; listener ownership cannot be inspected.",
                                         "Install iproute2."))
    ip_cmd = shutil.which("ip")
    if ip_cmd:
        addr_probe = _r14_run([ip_cmd, "-brief", "address"], timeout=8)
        if addr_probe.returncode == 0:
            useful = [line.strip() for line in addr_probe.stdout.splitlines()
                      if "127.0.0.1" not in line and " lo " not in line]
            results.append(_r14_print_result("LAN interface addresses", "PASS" if useful else "WARNING",
                                             " | ".join(useful[:8]) if useful else "No non-loopback interface address found."))
    results.append(_r14_print_result("Public ingress verification", "WARNING",
                                     "Not independently verifiable from this server alone; local curl/TLS success is not proof of Internet reachability.",
                                     "Verify from an external network and check cloud security lists/NSGs, provider routing, public IP mapping and inbound TCP 80/443."))
    if routes_path.is_file():
        try:
            cfg = json.loads(routes_path.read_text(encoding="utf-8-sig"))
            routes = cfg.get("routes")
            if not isinstance(routes, dict):
                raise ValueError("routes must be a JSON object")
            host = str(env.get("AJ_PUBLIC_HOST", "")).strip()
            route = routes.get(host) if host else None
            if route is None and routes:
                route = next(iter(routes.values()))
            if not isinstance(route, dict):
                results.append(_r14_print_result("Proxy route", "WARNING", "No route matching the configured public hostname was found."))
            else:
                target_host = str(route.get("targetHost", "127.0.0.1"))
                target_port = int(route.get("targetPort", 0))
                results.append(_r14_print_result("Proxy upstream", "PASS" if target_host in ("127.0.0.1", "::1", "localhost") and 1 <= target_port <= 65535 else "WARNING",
                                                 f"{target_host}:{target_port}",
                                                 "Check the route's upstream host and backend port against the application configuration."))
                if target_port:
                    try:
                        with socket.create_connection((target_host, target_port), timeout=3):
                            results.append(_r14_print_result("Proxy-to-backend TCP", "PASS", f"Connected to {target_host}:{target_port}."))
                    except OSError as exc:
                        results.append(_r14_print_result("Proxy-to-backend TCP", "FAIL", str(exc),
                                                         "Check backend process status, target port and loopback binding."))
        except (OSError, ValueError, TypeError, json.JSONDecodeError) as exc:
            results.append(_r14_print_result("Proxy route configuration", "FAIL", str(exc),
                                             "Validate proxy-routes.json and restore a known-good backup if malformed."))
    else:
        results.append(_r14_print_result("Proxy route configuration", "WARNING", "proxy-routes.json is missing."))
    for command, args in (("ufw", ["status", "verbose"]), ("iptables", ["-S", "INPUT"]), ("nft", ["list", "ruleset"])):
        exe = shutil.which(command)
        if not exe:
            results.append(_r14_print_result(command, "WARNING", "Command not installed; this firewall layer was not inspected."))
            continue
        cmd = [exe, *args]
        if hasattr(os, "geteuid") and os.geteuid() != 0 and shutil.which("sudo"):
            cmd = [shutil.which("sudo"), "-n", *cmd]
        probe = _r14_run(cmd, timeout=10)
        detail = (probe.stdout or probe.stderr).strip().splitlines()
        results.append(_r14_print_result(command, "PASS" if probe.returncode == 0 else "WARNING",
                                         (detail[0][:240] if detail else "No output.") +
                                         (" (read-only inspection)" if probe.returncode == 0 else " (not readable in this session)")))
    return results


def _r14_https_diagnostic(root: Path, allow_export=True):
    print("\nHTTPS AND CERTIFICATES")
    env = _r14_env_values(root)
    routes_path = root / "proxy-routes.json"
    results = []
    host = str(env.get("AJ_PUBLIC_HOST", "")).strip()
    cert_candidates = []
    if routes_path.is_file():
        try:
            cfg = json.loads(routes_path.read_text(encoding="utf-8-sig"))
            routes = cfg.get("routes", {})
            route = routes.get(host) if host else None
            if route is None and routes:
                route = next(iter(routes.values()))
            if isinstance(route, dict):
                for field in ("tlsCert", "tlsKey"):
                    value = route.get(field)
                    if value:
                        p = Path(value)
                        cert_candidates.append(p if p.is_absolute() else root / p)
        except Exception:
            pass
    cert = next((p for p in cert_candidates if p.name.lower().endswith((".pem", ".crt")) and p.is_file()), None)
    if cert:
        openssl = shutil.which("openssl")
        if openssl:
            probe = _r14_run([openssl, "x509", "-in", str(cert), "-noout", "-subject", "-issuer", "-dates", "-ext", "subjectAltName"], timeout=10)
            results.append(_r14_print_result("Certificate inspection", "PASS" if probe.returncode == 0 else "FAIL",
                                             (probe.stdout or probe.stderr).strip() or "No certificate details.",
                                             "Replace an invalid certificate with a verified certificate and matching route configuration." if probe.returncode else ""))
            if host and probe.returncode == 0:
                check = _r14_run([openssl, "x509", "-in", str(cert), "-noout", "-checkhost", host], timeout=8)
                results.append(_r14_print_result("Hostname/SAN coverage", "PASS" if check.returncode == 0 else "FAIL",
                                                 f"Certificate hostname check for {host}: {(check.stdout or check.stderr).strip()}",
                                                 "Issue or install a certificate whose SAN covers the selected hostname." if check.returncode else ""))
        else:
            results.append(_r14_print_result("OpenSSL", "WARNING", "OpenSSL is unavailable; certificate validity was not verified."))
    else:
        results.append(_r14_print_result("Certificate file", "WARNING", "No certificate path could be resolved from the active proxy route."))
    if host:
        try:
            with socket.create_connection(("127.0.0.1", int(env.get("AJ_HTTPS_PORT", "443"))), timeout=3) as raw:
                context = ssl.create_default_context()
                with context.wrap_socket(raw, server_hostname=host) as tls:
                    results.append(_r14_print_result("Local loopback HTTPS/SNI", "PASS",
                                                     f"TLS {tls.version()} negotiated for {host}; this verifies local ingress only."))
        except Exception as exc:
            results.append(_r14_print_result("Local loopback HTTPS/SNI", "FAIL", str(exc),
                                             "Check the HTTPS proxy listener, SNI route, certificate chain and local CA trust."))
    if cert and allow_export:
        export = input("Export the public server certificate or local root CA certificate (never a private key)? [y/N]: ").strip().lower()
        if export in ("y", "yes"):
            candidates = [cert]
            for candidate in (root / "server" / ".runtime-cert" / "tls").glob("*root-ca*.pem"):
                if "key" not in candidate.name.lower() and candidate.is_file():
                    candidates.append(candidate)
            print("Available public certificate files:")
            for idx, candidate in enumerate(dict.fromkeys(candidates), 1):
                print(f"  {idx}. {candidate}")
            selection = input("Select certificate number (blank to cancel): ").strip()
            if selection.isdigit() and 1 <= int(selection) <= len(list(dict.fromkeys(candidates))):
                chosen = list(dict.fromkeys(candidates))[int(selection)-1]
                destination = Path(input("Export destination path: ").strip()).expanduser()
                if not destination:
                    raise RuntimeError("Export destination is required.")
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(chosen, destination)
                try: os.chmod(destination, 0o644)
                except OSError: pass
                _r14_print_result("Certificate export", "PASS", f"Public certificate copied to {destination}. Private keys are not exportable here.")
    if cert:
        print("Browser trust guidance: public Let's Encrypt certificates need no manual CA import.")
        print("For a locally generated CA, import only the root CA certificate (never its private key). Firefox may use its own certificate store; Chrome, Brave and Edge generally use the OS trust store.")
    return results


def _r14_select_install_root():
    entered = input(f"AJ AlgoHomes installation directory [{DEFAULT_LINUX}]: ").strip() or str(DEFAULT_LINUX)
    root = Path(os.path.expandvars(os.path.expanduser(entered))).resolve()
    if not root.is_dir():
        raise RuntimeError(f"Installation directory does not exist: {root}")
    return root


def _r14_run_diagnostic_category(choice: int, root: Path):
    env = _r14_env_values(root)
    host = str(env.get("AJ_PUBLIC_HOST", "")).strip()
    if choice == 1: return _r14_diagnostic_superadmin(root)
    if choice == 2: return _r14_runtime_diagnostic()
    if choice == 3: return _r14_domain_diagnostic(root)
    if choice == 4: return _r14_encryption_diagnostic(root)
    if choice == 5: return _r14_dns_diagnostic(host)
    if choice == 6: return _r14_network_diagnostic(root)
    if choice == 7: return _r14_https_diagnostic(root)
    if choice == 8:
        combined = []
        for item in range(1, 8):
            print("\n" + "=" * 58)
            print(f"DIAGNOSTIC {item} OF 7")
            print("=" * 58)
            try:
                combined.extend(_r14_run_diagnostic_category(item, root))
            except Exception as exc:
                combined.append(_r14_print_result(f"Diagnostic {item}", "FAIL", str(exc),
                                                  "Review the affected configuration and rerun this diagnostic."))
        counts = {key: sum(1 for x in combined if x.get("status") == key) for key in ("PASS", "WARNING", "FAIL")}
        print("\nCONSOLIDATED DIAGNOSTIC REPORT")
        print("PASS:", counts["PASS"], "| WARNING:", counts["WARNING"], "| FAIL:", counts["FAIL"])
        if counts["FAIL"]:
            print("One or more issues require attention. No automatic firewall or service changes were made.")
        return combined
    return []


def diagnostics_menu():
    root = _r14_select_install_root()
    print("\n====================================================")
    print("             AJ ALGOHOMES SERVER DIAGNOSTICS")
    print("====================================================")
    options = (
        "First-time SuperAdmin setup",
        "Runtime and user PATH",
        "Domain, hostname and origin",
        "Configuration encryption",
        "DNS diagnostics",
        "Proxy and network bindings",
        "HTTPS and certificates",
        "Run all diagnostics",
        "Return to main menu",
    )
    while True:
        for index, label in enumerate(options, 1):
            print(f"  {index}. {label}")
        choice = input("Select a diagnostic [1-9]: ").strip()
        if choice == "9":
            return
        if choice not in tuple(str(x) for x in range(1, 9)):
            print("Invalid selection. Enter a number from 1 to 9.")
            continue
        try:
            _r14_run_diagnostic_category(int(choice), root)
        except KeyboardInterrupt:
            print("\nDiagnostic cancelled. No service was stopped.")
        except Exception as exc:
            print(f"[FAIL] Diagnostic could not complete: {exc}")
        input("\nPress Enter to return to diagnostics menu...")


def _r14_prestart_validation(root: Path, network: dict):
    """Fail closed on deployment-critical local configuration before starting services."""
    print("\nPRE-START DEPLOYMENT VALIDATION")
    failures = []
    required = ("package.json", "package-lock.json", "ajalgohomes.js",
                "proxy-server.js", "server/index.js", ".env", "proxy-routes.json")
    for rel in required:
        path = root / rel
        if not path.is_file() or path.stat().st_size == 0:
            failures.append(f"Required deployment file is missing or empty: {rel}")
        else:
            print(f"[PASS] {rel}")
    env = _r14_env_values(root)
    node = shutil.which("node")
    npm = shutil.which("npm")
    if not node:
        failures.append("Node.js executable is not available on the deployment PATH.")
    else:
        node_probe = _r14_run([node, "--version"], timeout=8)
        if node_probe.returncode:
            failures.append("Node.js version probe failed.")
        else:
            print(f"[PASS] Node.js runtime: {(node_probe.stdout or node_probe.stderr).strip()}")
    if not npm:
        failures.append("npm executable is not available on the deployment PATH.")
    else:
        npm_probe = _r14_run([npm, "--version"], timeout=8)
        if npm_probe.returncode:
            failures.append("npm version probe failed.")
        else:
            print(f"[PASS] npm runtime: {(npm_probe.stdout or npm_probe.stderr).strip()}")
    python_probe = _r14_run([sys.executable, "--version"], timeout=8)
    if python_probe.returncode:
        failures.append("Python runtime version probe failed.")
    else:
        print(f"[PASS] Python runtime: {(python_probe.stdout or python_probe.stderr).strip()}")
    origin = str(network.get("origin") or env.get("AJ_PUBLIC_ORIGIN") or "").strip()
    host = str(network.get("hostname") or env.get("AJ_PUBLIC_HOST") or "").strip()
    try:
        parsed = parse_https_origin(origin or host, require_public_hostname=False,
                                    allow_local_test_port=bool(network.get("local_test_fallback")))
        if host and parsed["hostname"] != host.lower().rstrip("."):
            failures.append("Selected HTTPS origin hostname does not match AJ_PUBLIC_HOST.")
        print(f"[PASS] Selected HTTPS origin: {parsed['origin']}")
    except Exception as exc:
        failures.append(f"Invalid selected HTTPS origin: {exc}")
    for key in ("backend_port", "frontend_port", "https_port"):
        value = network.get(key)
        if value is None:
            continue
        try:
            if not 1 <= int(value) <= 65535:
                raise ValueError()
        except (TypeError, ValueError):
            failures.append(f"Invalid {key}: {value!r}")
    routes_path = root / "proxy-routes.json"
    if routes_path.is_file():
        try:
            cfg = json.loads(routes_path.read_text(encoding="utf-8-sig"))
            routes = cfg.get("routes")
            route = routes.get(host) if isinstance(routes, dict) and host else None
            if not isinstance(routes, dict) or not routes:
                failures.append("proxy-routes.json has no valid routes object.")
            elif host and not isinstance(route, dict):
                failures.append(f"No proxy route exists for selected hostname {host}.")
            elif isinstance(route, dict):
                if int(route.get("targetPort", 0)) != int(network.get("backend_port", route.get("targetPort", 0))):
                    failures.append("Selected proxy upstream port does not match the configured backend port.")
                for field in ("tlsCert", "tlsKey"):
                    value = route.get(field)
                    if value:
                        candidate = Path(value)
                        if not candidate.is_absolute():
                            candidate = root / candidate
                        if not candidate.is_file():
                            failures.append(f"Proxy route {field} file is missing: {candidate}")
        except Exception as exc:
            failures.append(f"Proxy route configuration is invalid: {exc}")
    # Backend/frontend listeners must not be occupied before this installation starts.
    for key in ("backend_port", "frontend_port"):
        value = network.get(key)
        if value is not None:
            try:
                port = int(value)
                if not _is_port_available(port):
                    failures.append(f"TCP/{port} ({key}) is occupied before production startup.")
                else:
                    print(f"[PASS] TCP/{port} ({key}) is available.")
            except Exception as exc:
                failures.append(f"Could not verify {key}: {exc}")
    # Verify the selected route's certificate covers the deployment hostname.
    if routes_path.is_file() and host and network.get("ingress_mode") != "shared-existing-aj-proxy":
        try:
            cfg = json.loads(routes_path.read_text(encoding="utf-8-sig"))
            route = cfg.get("routes", {}).get(host, {})
            cert_value = route.get("tlsCert") if isinstance(route, dict) else None
            key_value = route.get("tlsKey") if isinstance(route, dict) else None
            if cert_value and key_value:
                cert_path = Path(cert_value)
                key_path = Path(key_value)
                if not cert_path.is_absolute(): cert_path = root / cert_path
                if not key_path.is_absolute(): key_path = root / key_path
                if not cert_path.is_file() or not key_path.is_file():
                    failures.append("Selected HTTPS route certificate or private-key file is missing.")
                else:
                    openssl = shutil.which("openssl")
                    if not openssl:
                        failures.append("OpenSSL is unavailable to validate the selected HTTPS certificate.")
                    else:
                        cert_check = _r14_run([openssl, "x509", "-in", str(cert_path), "-noout", "-checkhost", host, "-checkend", "3600"], timeout=10)
                        if cert_check.returncode:
                            failures.append(f"Selected HTTPS certificate is invalid, expires soon or does not cover {host}.")
                        else:
                            print(f"[PASS] HTTPS certificate validity and hostname coverage for {host}.")
            else:
                failures.append("Selected direct HTTPS proxy route is missing tlsCert/tlsKey configuration.")
        except Exception as exc:
            failures.append(f"HTTPS certificate preflight failed: {exc}")
    auth = _r14_auth_state(root)
    if auth["db_valid"] and auth["account_count"] == 0:
        if not auth["bootstrap_valid"]:
            failures.append("First-run SuperAdmin setup is pending but bootstrap JSON is missing/invalid.")
        elif not auth["token_valid"]:
            failures.append("First-run SuperAdmin setup is pending but no valid protected setup token is available.")
    elif auth["db_valid"] and auth["account_count"] > 0:
        print("[PASS] SuperAdmin account is already configured.")
    elif auth["db"].exists():
        failures.append("Auth database exists but its account state could not be verified.")
    else:
        print("[WARNING] Auth database is not present yet; source initialization may create it.")
    encrypted = _r14_encryption_diagnostic(root, allow_repair=False)
    if encrypted:
        failures.append("Configuration encryption key is missing while encrypted data may exist.")
    if failures:
        for failure in failures:
            print("[BLOCKED] " + failure)
        raise RuntimeError(f"Pre-start validation failed with {len(failures)} blocking issue(s). Production services were not started.")
    print("[PASS] Mandatory pre-start validation completed.")
    return True


def _relaunch_linux_as_invoking_user() -> None:
    """Do not drop explicitly granted root privileges during deployment.

    The previous handoff restarted a root-launched installer as SUDO_USER.
    On cloud images where the SSH account has no usable password, every later
    sudo operation then prompted for a password the operator could not supply.
    A deliberate `sudo -i` / root-shell launch must therefore remain privileged.
    A normal unprivileged launch remains unprivileged and uses the existing
    targeted sudo checks when system changes are required.
    """
    if not sys.platform.startswith("linux"):
        return
    if os.geteuid() == 0:
        invoking_user = str(os.environ.get("SUDO_USER", "")).strip()
        if invoking_user and invoking_user != "root":
            print(
                f"[INFO] Root deployment session detected (entered from {invoking_user}); "
                "keeping root privileges for privileged setup. No privilege handoff will occur.",
                flush=True,
            )
        else:
            print("[INFO] Running in a root deployment session; keeping root privileges.", flush=True)


if __name__=="__main__":
    try:
        _relaunch_linux_as_invoking_user()
        sys.exit(main())
    except KeyboardInterrupt: print("\nCancelled by user.",file=sys.stderr); sys.exit(130)
    except Exception as exc: print(f"\nDEPLOYMENT STOPPED: {exc}",file=sys.stderr); sys.exit(1)
