(function() {

	// Listings carousel
	const outer = document.getElementById('outer');
	var adjustTimeout;

	var lcConfig = {
	    container: '.listings .slider',
	    nav: false,
	    controls: true,
	    controlsContainer: '.controls',
	    speed: 500,
	    mouseDrag: true,
	    items: 1,
	    loop: true,
	    gutter: 0,
	    autoplay: true,
	    autoplayTimeout: 5000,
	    autoplayButtonOutput: false,
	    autoplayHoverPause: false,
	    responsive: {
	    	800: {
	    		items: 4,
			    gutter: 10
	    	},
	    	600: {
	    		items: 3,
	    		gutter: 10
	    	},
	    	400: {
	    		items: 2,
	    		gutter: 10
	    	}
	    }
	}

	document.addEventListener('DOMContentLoaded', function(e) {
		tns(lcConfig);
	});


	// Fade in when visible effect
	if (IntersectionObserver != undefined) {
	    threshold = 0.5;
	    outer.classList.add('has-intersection');
	    var observer = new IntersectionObserver(function(entries) {
	        if (entries[0].intersectionRatio > threshold) {
	            entries[0].target.classList.add('visible');
	        }
	        else {
	            entries[0].target.classList.remove('visible');
	        }
	    }, {threshold: threshold});
	    observer.observe(outer);
	}
	else {
	    outer.addClass('visible');
	}


	// Analytics tracking
    document.body.addEventListener('click', function(e) {
		const el = e.target.closest('[data-tracking-link-name]') || e.target;
		const linkName = el.dataset.trackingLinkName || '';
        if (!linkName) {
            return;
        }
        track_click(linkName);
    });

    function track_click(tlName) {
        if (!document.cookie.split('; ').find((row) => row.startsWith('ccpaoptout='))?.split('=')[1] && rdcAnalytics.dynamicModules) {
            MOVEAnalytics.trackEvent('click', {linkName: `${rdcAnalytics.dynamicModules}:${tlName}`});
        }
    }


    // Add cid and claimSource to links.
    const currURL = new URL(document.location.href);
    const cid = currURL.searchParams.get('cid') || rdcAnalytics.cid;
    const claimSource = currURL.searchParams.get('claimSource') || rdcAnalytics.claimSource;
    if (cid || claimSource) {
    	document.body.addEventListener('click', function(e) {
			const el = e.target.closest('a') || e.target;
    		if ((el.tagName.toLowerCase() != 'a') || !el.href) {
    			return;
    		}
    		var url = new URL(el.href);
    		if (cid) {
	    		url.searchParams.set('cid', cid);
	    	}
	    	if (claimSource) {
	    		url.searchParams.set('claimSource', claimSource);
	    	}
    		el.href = url.href;
    	});
    }


})();