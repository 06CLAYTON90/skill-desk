// One record per month. The home page scene, the notes and the booking prices all read from here.
const S={dry:{sky:'#cfe6e6',sea:'#3d8f97',far:'#7fa39b',field:'#c9b562',fieldB:'#b59f4a',cloud:.35,rain:0,sun:1,fruit:0},
mango:{sky:'#f3e2b3',sea:'#3a8a8f',far:'#8fa287',field:'#b98f4c',fieldB:'#a47a3b',cloud:.15,rain:0,sun:1,fruit:1},
rain:{sky:'#a9bdc0',sea:'#4d6f74',far:'#5f7f78',field:'#4f9a52',fieldB:'#3d8444',cloud:1,rain:.8,sun:0,fruit:0},
green:{sky:'#c3dbd8',sea:'#3f858a',far:'#5e8f7a',field:'#86b04a',fieldB:'#719a3c',cloud:.6,rain:0,sun:.7,fruit:0}};
window.MONTHS=[
['Jan','January','dry',14500,'Cool mornings, flat sea, clear water. The busiest month after December, so book early.'],
['Feb','February','dry',13000,'Warm days and cool nights. Cashew trees flower and the lanes smell of them.'],
['Mar','March','mango',11500,'The heat arrives by noon. Swim early, sleep after lunch, walk at six.'],
['Apr','April','mango',12500,'The first Alphonso mangoes, from the tree by the well. Hot afternoons and warm sea.'],
['May','May','mango',12500,'Kokum fruit ripens on the tree the house is named for. Very hot, with clouds building late in the month.'],
['Jun','June','rain',8000,'The monsoon breaks. The sea is closed to swimmers and the hills turn green within days.'],
['Jul','July','rain',7500,'Rain most of the day. Farmers plant rice below the verandah. Come to read, cook and listen.'],
['Aug','August','rain',7500,'Long rain, short bright gaps, full waterfalls inland. Our quietest month.'],
['Sep','September','green',9000,'Showers ease and everything is green. The sea is still rough, so swimming waits until October.'],
['Oct','October','green',11000,'Rice is ready to cut. Clear light, humid afternoons, and boats back in the water.'],
['Nov','November','dry',13000,'Dry air and calm sea. The best month for long walks along the cliff.'],
['Dec','December','dry',16000,'Cool evenings and a full house. Three-night minimum in the last week of the year.']
].map(([short,name,season,rate,note])=>({short,name,rate,note,...S[season]}));
