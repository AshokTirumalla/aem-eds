import { createOptimizedPicture } from '../../scripts/aem.js';

export default function decorate(block) {
  const lcpImg = document.querySelector('main img');
  /* change to ul, li */
  const ul = document.createElement('ul');
  [...block.children].forEach((row) => {
    const li = document.createElement('li');
    while (row.firstElementChild) li.append(row.firstElementChild);
    [...li.children].forEach((div) => {
      if (div.children.length === 1 && div.querySelector('picture')) div.className = 'cards-card-image';
      else div.className = 'cards-card-body';
    });
    ul.append(li);
  });
  ul.querySelectorAll('picture > img').forEach((img) => {
    // keep the server-rendered picture for the LCP image so its request matches the initial HTML
    if (img === lcpImg) {
      img.setAttribute('loading', 'eager');
      img.setAttribute('fetchpriority', 'high');
      return;
    }
    img.closest('picture').replaceWith(createOptimizedPicture(img.src, img.alt, false, [{ width: '750' }]));
  });
  block.replaceChildren(ul);
}
