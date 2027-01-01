import { cn } from "@/lib/utils";

// Songsterr's 64px favicon, embedded so nothing loads from songsterr.com.
const ICON =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAMAAACdt4HsAAAAMFBMVEVHcEwFmPIFmvIFm/MIks0Cje4Cku8Ho/cDl/L///8FnvQLp/hXtPWLyPi13fvY7v1OH9A5AAAABXRSTlMAStGEAZJhjDYAAAOjSURBVFiFpVeLlusqCDVpRevz///2gjzUJDOnsy5JEyPsDQJJl86pHK8z5K8knK/DXeX1JdjktcGP849wlHNG8T6+h62BGsOxaIOa/LikRXFMfGBwDijzrnMM0ou4CcZwBpbMYB3rMMypoBZZtOd75F+f83aEC2DCTM+1mLarpJRLRSk42jULdcgJM3CF4nwKpX1Ues3pAs5zeNAKrs5L/ezSa0g3M+Z4WQonvH3u8gNFyKe7zKcn+KAojwzJjav86PYD/vNpaRglM+eTI+Apmok/+O+tJLaxmxCEOUdn7DdsKznGlNRIwQJxXGcapqcctDywQ093vsidDscPqkw7Qc+ijHEEkcLtcDY7zFJae6AyutTWaSm1pIsgyi2PtfcQF4Iis2s7zCWI05UALWuuGz6WS1J7iXsQC0HZTStZXpva1hV+IOhdPXbExwe8MD9FQC2QQeMICx7zh9L6E8MkiClXDC9L/aOtqRcPECOAz0KRN4Io8MRlzGYTm1BBNGlzeYJxAxznNatJlABGE5VaBkGQAjGAMC6KcyGRCHCZ6o3802SlAWhUSYOwCOgyGlZcyODTQB0XTIOwfhSAEQh8PFCgRqApHI4ztXNvVoiiGEoiDYZ38uOZIBgB54CKAMvXrghKcsD+R9mlkUK0JmhLEUAnq3l1kblIlr5bCLAPwDgkiUTAwNEHykFBS/eU6Qy7sOGbLN2QbQkCdHGGAK03UALNAbrn3LfRCTBzwOLiItSwjKOisylYbbkeUkbxmXaCGNUxZk6WWzQ9vWzqxwimBTqG1RZSTksS5wpuBGBLj9BtNaatt8ruOcD3VpLfPLafDBNOk3j9ZJeNAEaBxgvfevVavWCLuH1QCD9OOlyMSkH23b6ClHN4/qSBwul0QgQUwM3uiaGCeacWcfSO8hCWd4EjxWXfP+sjHYJCJmcPQEnrfvm4s+32x1Ioz5Eh/HPjKqT4PVgJKFoMAuZfG0g9YIbhZDRn14BbHAgvAmYcDePgIn7PW/X+arHLjeDKgG/hrxx3ghvD4PiOQFv2ytB+i8ATblwYT/dbHobK1GAQPNwJfn1m5V5MvzhRMzU93WuBT5X9j2I7efO68Kjxyx1aYzm857Lbqy9atmClPXmPWw4Fgt9NqQPLCufLYjtS4CwErxprvDm94mfAKLjheL/PaXaF/UtO3nQ9aH6Bryrdtn3j7EkO23j+P7x749b37/Bz34C//uz+fd2/4/b/a+e4/Vf8f6jnfhIhRJxMAAAAAElFTkSuQmCC";

/** Decorative: every use sits beside the word Songsterr. */
export function SongsterrIcon({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={ICON}
      alt=""
      data-songsterr-icon
      className={cn("size-4 shrink-0", className)}
    />
  );
}
