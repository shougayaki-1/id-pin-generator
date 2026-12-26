for (const link of document.querySelectorAll('a[download]')) {
  link.addEventListener('click', () => {
    document.getElementById('download-status').textContent =
      'ブラウザのダウンロード一覧で保存先を確認し、保存したHTMLをEdgeまたはChromeで開いてください。';
  });
}
